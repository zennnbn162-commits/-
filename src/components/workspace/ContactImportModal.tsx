import { useMemo, useRef, useState } from 'react';
import { Download, FileUp, Upload, X } from 'lucide-react';
import { formatUah } from '../../lib/api';
import {
  buildContactsCsvTemplate,
  parseContactsText,
  type ParsedContactRow,
} from '../../lib/contactImport';
import { importLeadsBatch } from '../../lib/firestoreStore';
import { BUSINESS_CATEGORIES, type LeadItem } from '../../types';

interface ContactImportModalProps {
  existingLeads: LeadItem[];
  onClose: () => void;
  onImported: (result: { count: number; source: string }) => void;
}

export function ContactImportModal({
  existingLeads,
  onClose,
  onImported,
}: ContactImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [defaultCategory, setDefaultCategory] = useState<string>(BUSINESS_CATEGORIES[0]);
  const [defaultSource, setDefaultSource] = useState('Імпорт контактів');
  const [defaultAmount, setDefaultAmount] = useState('15000');
  const [defaultNextAction, setDefaultNextAction] = useState('Перше повідомлення з КП');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [deselected, setDeselected] = useState<Record<string, boolean>>({});
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedRows = useMemo<ParsedContactRow[]>(() => {
    const amount = Math.max(0, Math.round(Number(defaultAmount) || 0));
    return parseContactsText(
      rawText,
      {
        category: defaultCategory,
        potentialAmount: amount,
        source: defaultSource.trim() || 'Імпорт контактів',
        nextAction: defaultNextAction.trim() || 'Перше повідомлення з КП',
      },
      existingLeads
    );
  }, [rawText, defaultCategory, defaultAmount, defaultSource, defaultNextAction, existingLeads]);

  const selectableRows = useMemo(
    () => parsedRows.filter((r) => !skipDuplicates || !r.isDuplicate),
    [parsedRows, skipDuplicates]
  );

  const selectedRows = useMemo(
    () => selectableRows.filter((r) => !deselected[r.rowKey]),
    [selectableRows, deselected]
  );

  const duplicateCount = parsedRows.filter((r) => r.isDuplicate).length;

  async function handleFileChange(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > 5 * 1024 * 1024) {
      setError('Файл завеликий (максимум 5 МБ). Розділіть список на частини.');
      return;
    }
    try {
      const content = await file.text();
      setFileName(file.name);
      setRawText(content);
      setDeselected({});
    } catch {
      setError('Не вдалося прочитати файл. Спробуйте UTF-8 CSV, TSV, VCF або TXT.');
    }
  }

  function handleDownloadTemplate() {
    const csv = buildContactsCsvTemplate();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nexora-contacts-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleImport() {
    if (selectedRows.length === 0) {
      setError('Немає вибраних контактів для імпорту.');
      return;
    }
    setImporting(true);
    setError(null);
    try {
      const source = defaultSource.trim() || 'Імпорт контактів';
      const nextAction = defaultNextAction.trim() || 'Перше повідомлення з КП';
      const res = await importLeadsBatch(
        selectedRows.map((row) => ({
          company_name: row.company_name,
          contact_name: row.contact_name,
          contact_info: row.contact_info,
          category: row.category,
          needs: row.needs,
          potential_amount: row.potential_amount,
          source,
          next_action: nextAction,
        }))
      );
      onImported({ count: res.importedCount, source });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося імпортувати контакти в CRM.');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-4xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-6 space-y-5 my-auto max-h-[92vh] flex flex-col">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Завантажити контакти в CRM
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Підтримуються файли CSV / TSV (з Excel чи Google Таблиць), vCard (.vcf з телефону / Google Контактів) або вставлений список рядків.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto space-y-4 pr-1 flex-1">
          {/* Upload + Template row */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14]">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.txt,.vcf,text/csv,text/vcard,text/plain"
                className="hidden"
                onChange={(e) => handleFileChange(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                Обрати файл (.csv / .vcf / .txt)
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {fileName ? `Файл: ${fileName}` : 'або вставте контакти у поле нижче'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-cyan-500" />
              Шаблон CSV
            </button>
          </div>

          {/* Paste raw list */}
          <div className="space-y-1.5">
            <label
              htmlFor="contacts-raw-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Вставте таблицю з Excel / Google Sheets або список (по 1 контакту в рядку)
            </label>
            <textarea
              id="contacts-raw-input"
              rows={4}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setDeselected({});
              }}
              placeholder={
                'Приклад:\nСалон краси Aura; Олена; +380671234567; @aura_beauty\nКав\'ярня Ранкова; +380509876543; info@rankova.ua\n+380931112233'
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
            />
          </div>

          {/* Defaults */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Категорія за замовчуванням
              </label>
              <select
                value={defaultCategory}
                onChange={(e) => setDefaultCategory(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              >
                {BUSINESS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Мітка джерела
              </label>
              <input
                type="text"
                value={defaultSource}
                onChange={(e) => setDefaultSource(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Орієнтовна сума (₴)
              </label>
              <input
                type="number"
                min={0}
                value={defaultAmount}
                onChange={(e) => setDefaultAmount(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060A14] text-xs font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Наступна дія
              </label>
              <input
                type="text"
                value={defaultNextAction}
                onChange={(e) => setDefaultNextAction(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Preview table */}
          {parsedRows.length > 0 ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                  Розпізнано: <strong className="text-slate-900 dark:text-white">{parsedRows.length}</strong>
                  {' · '}Дублікатів:{' '}
                  <strong className={duplicateCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-white'}>
                    {duplicateCount}
                  </strong>
                  {' · '}До імпорту:{' '}
                  <strong className="text-cyan-600 dark:text-cyan-400">{selectedRows.length}</strong>
                </span>

                <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="accent-cyan-600"
                  />
                  Пропускати дублікати автоматично
                </label>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100 dark:bg-[#060A14] border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2 px-3 w-8">✓</th>
                      <th className="py-2 px-3">Компанія / Ім’я</th>
                      <th className="py-2 px-3">Контакти</th>
                      <th className="py-2 px-3">Категорія</th>
                      <th className="py-2 px-3 text-right">Сума</th>
                      <th className="py-2 px-3">Статус</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {parsedRows.slice(0, 200).map((row) => {
                      const blockedByDup = skipDuplicates && row.isDuplicate;
                      const checked = !blockedByDup && !deselected[row.rowKey];
                      return (
                        <tr
                          key={row.rowKey}
                          className={
                            blockedByDup
                              ? 'opacity-50 bg-slate-50/50 dark:bg-slate-900/20'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-900/40'
                          }
                        >
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              disabled={blockedByDup}
                              checked={checked}
                              onChange={(e) =>
                                setDeselected((prev) => ({
                                  ...prev,
                                  [row.rowKey]: !e.target.checked,
                                }))
                              }
                              className="accent-cyan-600"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {row.company_name}
                            </div>
                            {row.contact_name !== row.company_name && (
                              <div className="text-[11px] text-slate-500">{row.contact_name}</div>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {row.contact_info}
                          </td>
                          <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                            {row.category}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {formatUah(row.potential_amount)}
                          </td>
                          <td className="py-2 px-3 text-[11px]">
                            {row.isDuplicate ? (
                              <span className="text-amber-600 dark:text-amber-400">
                                {row.duplicateReason || 'Дублікат'}
                              </span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400">Готово</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {parsedRows.length > 200 && (
                <p className="text-[11px] text-slate-500">
                  Показано перші 200 рядків у таблиці перегляду; імпортуються всі вибрані ({selectedRows.length}).
                </p>
              )}
            </div>
          ) : rawText.trim().length > 0 ? (
            <div className="p-4 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
              Не вдалося розпізнати контакти. Переконайтесь, що в кожному рядку є телефон, email, @telegram або посилання.
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
            <FileUp className="w-3.5 h-3.5" />
            Після імпорту можна одразу натиснути «Працювати по черзі» в CRM.
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Скасувати
            </button>
            <button
              type="button"
              disabled={importing || selectedRows.length === 0}
              onClick={handleImport}
              className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer tabular-nums"
            >
              {importing ? 'Імпортуємо...' : `Імпортувати (${selectedRows.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
