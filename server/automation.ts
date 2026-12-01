import { db, newId, nowIso } from './db.ts';
import { sendTelegramMessage } from './integrations.ts';

export interface AutomationRuleRow {
  id: string;
  name: string;
  trigger_event: string;
  condition_desc: string;
  action_type: string;
  is_enabled: number;
  runs_count: number;
  last_run_at: string;
  created_at: string;
}

export async function triggerAutomationEvent(
  event: string,
  payload: Record<string, unknown>
): Promise<Array<{ ruleId: string; status: string; detail: string }>> {
  const rules = db
    .prepare('SELECT * FROM automation_rules WHERE trigger_event = ? AND is_enabled = 1')
    .all(event) as unknown as AutomationRuleRow[];

  const results: Array<{ ruleId: string; status: string; detail: string }> = [];

  for (const rule of rules) {
    let status = 'Виконано';
    let detail = '';
    const retries = 0;

    try {
      if (rule.action_type === 'telegram_notify_and_log') {
        const company = String(payload.companyName || 'Новий клієнт');
        const contact = String(payload.contactInfo || '—');
        const needs = String(payload.needs || 'Запит з сайту');
        const tgRes = await sendTelegramMessage(
          `NEXORA CRM — Нова заявка\nКомпанія: ${company}\nКонтакт: ${contact}\nЗапит: ${needs}`
        );
        if (tgRes.sent) {
          detail = `Сповіщення в Telegram доставлено для «${company}».`;
        } else {
          status = 'Виконано (без Telegram)';
          detail = `Заявку «${company}» зафіксовано. Telegram: ${tgRes.reason}`;
        }
      } else if (rule.action_type === 'prepare_proposal_draft') {
        const leadId = String(payload.leadId || '');
        const company = String(payload.companyName || 'Клієнт');
        const amount = Number(payload.potentialAmount || 0);
        if (leadId) {
          const existing = db
            .prepare('SELECT id FROM proposals_invoices WHERE lead_id = ? LIMIT 1')
            .get(leadId) as { id: string } | undefined;
          if (!existing) {
            const invNum = `KP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
            db.prepare(
              `INSERT INTO proposals_invoices (id, invoice_number, lead_id, service_id, title, items_json, total_amount, status, idempotency_key, ai_proposal_text, paid_at, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'Чернетка', ?, '', '', ?)`
            ).run(
              newId('inv'),
              invNum,
              leadId,
              String(payload.serviceId || 'srv_complex'),
              `Комерційна пропозиція для ${company}`,
              JSON.stringify([
                {
                  name: String(payload.serviceName || 'Цифрове рішення NEXORA'),
                  amount: amount > 0 ? amount : 18000,
                },
              ]),
              amount > 0 ? amount : 18000,
              `auto_${leadId}`,
              nowIso()
            );
            detail = `Створено чернетку КП/рахунку ${invNum} для «${company}».`;
          } else {
            detail = `Для «${company}» вже існує активна пропозиція.`;
          }
        } else {
          detail = 'Пропущено: відсутній ID клієнта.';
        }
      } else if (rule.action_type === 'mark_lead_paid') {
        const leadId = String(payload.leadId || '');
        const invoiceNumber = String(payload.invoiceNumber || '');
        const amount = Number(payload.totalAmount || 0);
        if (leadId) {
          db.prepare('UPDATE leads SET status = ?, updated_at = ? WHERE id = ?').run(
            'Оплата',
            nowIso(),
            leadId
          );
          const tgRes = await sendTelegramMessage(
            `NEXORA Фінанси — Отримано оплату\nРахунок: ${invoiceNumber}\nСума: ${amount} ₴`
          );
          detail = tgRes.sent
            ? `Статус клієнта оновлено на «Оплата», сповіщення в Telegram надіслано.`
            : `Статус клієнта оновлено на «Оплата» (${invoiceNumber}).`;
        } else {
          detail = 'Не вказано leadId для оновлення.';
        }
      } else if (rule.action_type === 'telegram_alert_ad_efficiency') {
        const campaignName = String(payload.name || 'Кампанія');
        const spent = Number(payload.spent || 0);
        const budget = Number(payload.totalBudget || 0);
        const conversions = Number(payload.conversions || 0);
        if (budget > 0 && spent / budget > 0.7 && conversions === 0) {
          await sendTelegramMessage(
            `NEXORA Ads Увага: кампанія «${campaignName}» витратила ${spent} з ${budget} ₴ без конверсій.`
          );
          detail = `Зафіксовано перевитрату по «${campaignName}» (${spent}/${budget} ₴).`;
        } else {
          detail = `Показники кампанії «${campaignName}» в межах норми.`;
        }
      } else {
        detail = `Сценарій ${rule.action_type} оброблено.`;
      }
    } catch (err) {
      status = 'Помилка';
      detail = err instanceof Error ? err.message : 'Невідома помилка автоматизації';
    }

    const now = nowIso();
    db.prepare(
      'UPDATE automation_rules SET runs_count = runs_count + 1, last_run_at = ? WHERE id = ?'
    ).run(now, rule.id);

    db.prepare(
      `INSERT INTO automation_logs (id, rule_id, rule_name, trigger_event, status, retries, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(newId('log'), rule.id, rule.name, event, status, retries, detail, now);

    results.push({ ruleId: rule.id, status, detail });
  }

  return results;
}
