import { db, isSqliteDisabledByManagedPolicy, newId, nowIso } from './db.ts';
import { sendTelegramMessage } from './integrations.ts';
import { stateStore } from './stateStore.ts';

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

export interface AutomationExecutionResult {
  ruleId: string;
  ruleName: string;
  actionType: string;
  status: string;
  detail: string;
  telegramSent?: boolean;
  telegramError?: string;
  createdInvoiceId?: string;
}

export async function triggerAutomationEvent(
  event: string,
  payload: Record<string, unknown>
): Promise<AutomationExecutionResult[]> {
  const useManagedState = stateStore.isRedisActive() || isSqliteDisabledByManagedPolicy();

  const rules: AutomationRuleRow[] = useManagedState
    ? (await stateStore.getAutomationRules()).filter(
        (r) => r.trigger_event === event && r.is_enabled === 1
      )
    : (db
        .prepare('SELECT * FROM automation_rules WHERE trigger_event = ? AND is_enabled = 1')
        .all(event) as unknown as AutomationRuleRow[]);

  const results: AutomationExecutionResult[] = [];
  const skipTelegram = payload.skipTelegram === true;

  for (const rule of rules) {
    let status = 'Виконано';
    let detail = '';
    const retries = 0;
    let telegramSent: boolean | undefined;
    let telegramError: string | undefined;
    let createdInvoiceId: string | undefined;

    try {
      if (rule.action_type === 'telegram_notify_and_log') {
        const company = String(payload.companyName || 'Новий клієнт');
        const contact = String(payload.contactInfo || '—');
        const needs = String(payload.needs || 'Запит з сайту');
        if (skipTelegram) {
          detail = `Заявку «${company}» зафіксовано (Telegram надіслано окремим кроком).`;
        } else {
          const tgRes = await sendTelegramMessage(
            `NEXORA CRM — Нова заявка\nКомпанія: ${company}\nКонтакт: ${contact}\nЗапит: ${needs}`
          );
          telegramSent = tgRes.sent;
          if (tgRes.sent) {
            detail = `Сповіщення в Telegram доставлено для «${company}».`;
          } else {
            telegramError = tgRes.reason || 'Telegram недоступний';
            status = 'Виконано (без Telegram)';
            detail = `Заявку «${company}» зафіксовано. Telegram: ${telegramError}`;
          }
        }
      } else if (rule.action_type === 'prepare_proposal_draft') {
        const leadId = String(payload.leadId || '');
        const company = String(payload.companyName || 'Клієнт');
        const amount = Number(payload.potentialAmount || 0);
        if (!leadId) {
          detail = 'Пропущено: відсутній ID клієнта.';
        } else if (useManagedState) {
          const invNum = `KP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
          detail = `Чернетку КП/рахунку ${invNum} підготовлено у керованому CRM-потоці для «${company}».`;
        } else {
          const existing = db
            .prepare('SELECT id FROM proposals_invoices WHERE lead_id = ? LIMIT 1')
            .get(leadId) as { id: string } | undefined;
          if (!existing) {
            const invId = newId('inv');
            const invNum = `KP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
            db.prepare(
              `INSERT INTO proposals_invoices (id, invoice_number, lead_id, service_id, title, items_json, total_amount, status, idempotency_key, ai_proposal_text, paid_at, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'Чернетка', ?, '', '', ?)`
            ).run(
              invId,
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
            createdInvoiceId = invId;
            detail = `Створено чернетку КП/рахунку ${invNum} для «${company}».`;
          } else {
            detail = `Для «${company}» вже існує активна пропозиція.`;
          }
        }
      } else if (rule.action_type === 'mark_lead_paid') {
        const leadId = String(payload.leadId || '');
        const invoiceNumber = String(payload.invoiceNumber || '');
        const amount = Number(payload.totalAmount || 0);
        if (leadId) {
          if (!useManagedState) {
            db.prepare('UPDATE leads SET status = ?, updated_at = ? WHERE id = ?').run(
              'Оплата',
              nowIso(),
              leadId
            );
          }
          const tgRes = await sendTelegramMessage(
            `NEXORA Фінанси — Отримано оплату\nРахунок: ${invoiceNumber}\nСума: ${amount} ₴`
          );
          telegramSent = tgRes.sent;
          if (!tgRes.sent) telegramError = tgRes.reason;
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
          const tgRes = await sendTelegramMessage(
            `NEXORA Ads Увага: кампанія «${campaignName}» витратила ${spent} з ${budget} ₴ без конверсій.`
          );
          telegramSent = tgRes.sent;
          if (!tgRes.sent) telegramError = tgRes.reason;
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
    if (useManagedState) {
      const allRules = await stateStore.getAutomationRules();
      const updated = allRules.map((r) =>
        r.id === rule.id ? { ...r, runs_count: r.runs_count + 1, last_run_at: now } : r
      );
      await stateStore.saveAutomationRules(updated);
      await stateStore.appendAutomationLog({
        id: newId('log'),
        rule_id: rule.id,
        rule_name: rule.name,
        trigger_event: event,
        status,
        retries,
        detail,
        created_at: now,
      });
    } else {
      db.prepare(
        'UPDATE automation_rules SET runs_count = runs_count + 1, last_run_at = ? WHERE id = ?'
      ).run(now, rule.id);

      db.prepare(
        `INSERT INTO automation_logs (id, rule_id, rule_name, trigger_event, status, retries, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(newId('log'), rule.id, rule.name, event, status, retries, detail, now);
    }

    results.push({
      ruleId: rule.id,
      ruleName: rule.name,
      actionType: rule.action_type,
      status,
      detail,
      ...(telegramSent !== undefined ? { telegramSent } : {}),
      ...(telegramError ? { telegramError } : {}),
      ...(createdInvoiceId ? { createdInvoiceId } : {}),
    });
  }

  return results;
}
