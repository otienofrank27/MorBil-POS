import React, { useState } from 'react';
import { ArrowRightLeft, Check, Plus } from 'lucide-react';
import type { CurrencyPreferences, ExchangeRateRecord } from '../../types/pos';
import {
  convertMinorUnits,
  formatMinorUnits,
  getCurrencyByCode,
  ISO_CURRENCIES,
  toMinorUnits,
  validateExchangeRate,
} from '../../utils/currency';

interface CurrencyPreferencesViewProps {
  currencyPreferences: CurrencyPreferences;
  canEditBusiness?: boolean;
  onUpdateCurrencies: (next: CurrencyPreferences) => void | Promise<void>;
}

export const CurrencyPreferencesView: React.FC<CurrencyPreferencesViewProps> = ({
  currencyPreferences,
  canEditBusiness = true,
  onUpdateCurrencies,
}) => {
  const baseCode = currencyPreferences.baseCurrencyCode;
  const secondaryOptions = ISO_CURRENCIES.filter((c) => c.code !== baseCode);

  const [rateFromCurrency, setRateFromCurrency] = useState<string>(
    secondaryOptions[0]?.code ?? 'EUR'
  );
  const [rateInput, setRateInput] = useState<string>('1.00');
  const [rateNote, setRateNote] = useState<string>('');
  const [rateError, setRateError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [saveError, setSaveError] = useState<string | null>(null);

  const [calcAmount, setCalcAmount] = useState<string>('100.00');
  const [calcFromCurrency, setCalcFromCurrency] = useState<string>(
    currencyPreferences.acceptedCurrencyCodes.find((c) => c !== baseCode) ?? baseCode
  );

  const handleBaseCurrencyChange = async (nextBase: string) => {
    if (!canEditBusiness) return;
    setSaveError(null);
    setSaveNotice(null);
    const updatedAccepted = Array.from(
      new Set([nextBase, ...currencyPreferences.acceptedCurrencyCodes])
    );
    try {
      await onUpdateCurrencies({
        ...currencyPreferences,
        baseCurrencyCode: nextBase,
        acceptedCurrencyCodes: updatedAccepted,
      });
      if (rateFromCurrency === nextBase) {
        const alt = ISO_CURRENCIES.find((c) => c.code !== nextBase)?.code ?? 'USD';
        setRateFromCurrency(alt);
      }
      setSaveNotice(`Base currency updated to ${nextBase}.`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to update base currency.');
    }
  };

  const toggleAcceptedCurrency = async (code: string) => {
    if (!canEditBusiness || code === baseCode) return;
    setSaveError(null);
    setSaveNotice(null);
    const exists = currencyPreferences.acceptedCurrencyCodes.includes(code);
    const nextAccepted = exists
      ? currencyPreferences.acceptedCurrencyCodes.filter((c) => c !== code)
      : [...currencyPreferences.acceptedCurrencyCodes, code];

    try {
      await onUpdateCurrencies({
        ...currencyPreferences,
        acceptedCurrencyCodes: nextAccepted,
      });
      setSaveNotice(
        exists
          ? `${code} removed from accepted tender currencies.`
          : `${code} added to accepted tender currencies.`
      );
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to update accepted currencies.');
    }
  };

  const handleSaveRate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEditBusiness) return;
    setSaveError(null);
    setSaveNotice(null);
    const validation = validateExchangeRate(rateInput);
    if (!validation.valid || validation.value === undefined) {
      setRateError(validation.error ?? 'Invalid rate');
      return;
    }

    setRateError(null);
    const pairKey = `${rateFromCurrency}->${baseCode}`;
    const entry: ExchangeRateRecord = {
      id: `rate_${Date.now()}`,
      fromCurrency: rateFromCurrency,
      toCurrency: baseCode,
      rate: validation.value,
      source: 'manual',
      updatedAt: new Date().toISOString(),
      note: rateNote.trim() || undefined,
    };

    const nextAccepted = Array.from(
      new Set([...currencyPreferences.acceptedCurrencyCodes, rateFromCurrency])
    );

    try {
      await onUpdateCurrencies({
        ...currencyPreferences,
        acceptedCurrencyCodes: nextAccepted,
        activeRates: {
          ...currencyPreferences.activeRates,
          [pairKey]: validation.value,
        },
        rateHistory: [entry, ...currencyPreferences.rateHistory].slice(0, 50),
      });

      setRateNote('');
      setSaveNotice(`Saved rate: 1 ${rateFromCurrency} = ${validation.value} ${baseCode}.`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save exchange rate.');
    }
  };

  const activeRateForCalc = (() => {
    if (calcFromCurrency === baseCode) return 1;
    const direct = currencyPreferences.activeRates[`${calcFromCurrency}->${baseCode}`];
    if (direct) return direct;
    const inverse = currencyPreferences.activeRates[`${baseCode}->${calcFromCurrency}`];
    if (inverse && inverse > 0) return 1 / inverse;
    return null;
  })();

  const conversionPreview = (() => {
    if (activeRateForCalc === null) return null;
    try {
      const fromDef = getCurrencyByCode(calcFromCurrency);
      const minor = toMinorUnits(calcAmount || '0', fromDef.decimalPlaces);
      const convertedMinor = convertMinorUnits(minor, calcFromCurrency, baseCode, activeRateForCalc);
      return {
        inputFormatted: formatMinorUnits(minor, calcFromCurrency),
        outputFormatted: formatMinorUnits(convertedMinor, baseCode),
      };
    } catch {
      return null;
    }
  })();

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
            Multi-Currency Preferences
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Configure ISO 4217 base currency, accepted payment currencies, and manual exchange rates.
            Amounts use integer minor-unit math to prevent floating-point drift.
          </p>
        </div>
        {saveNotice && (
          <div
            role="status"
            className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            {saveNotice}
          </div>
        )}
      </div>

      {saveError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {saveError}
        </div>
      )}

      {!canEditBusiness && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
          Read-only view: requires Change Business Settings permission to modify business currencies or exchange rates.
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Base & Accepted Currencies
          </h3>
          <div className="mt-4">
            <label
              htmlFor="base-currency-select"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              Business Base Currency
            </label>
            <select
              id="base-currency-select"
              disabled={!canEditBusiness}
              value={baseCode}
              onChange={(e) => void handleBaseCurrencyChange(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {ISO_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name} ({c.symbol}, {c.decimalPlaces} decimals)
                </option>
              ))}
            </select>
          </div>

          <div className="mt-6">
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Accepted Transaction Currencies
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Historical transactions always preserve their original currency and exchange rate.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ISO_CURRENCIES.map((currency) => {
                const isBase = currency.code === baseCode;
                const isSelected = currencyPreferences.acceptedCurrencyCodes.includes(currency.code);
                return (
                  <button
                    key={currency.code}
                    type="button"
                    disabled={isBase || !canEditBusiness}
                    onClick={() => void toggleAcceptedCurrency(currency.code)}
                    aria-pressed={isSelected}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600 ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-50/70 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300 dark:hover:bg-slate-800'
                    } ${isBase || !canEditBusiness ? 'cursor-default opacity-75' : ''}`}
                  >
                    <span className="font-mono font-semibold">{currency.code}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="space-y-6">
          <form
            onSubmit={handleSaveRate}
            className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Configure Manual Exchange Rate
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Define how many units of {baseCode} equal 1 unit of the selected foreign currency.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="rate-from-currency"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Foreign Currency
                </label>
                <select
                  id="rate-from-currency"
                  value={rateFromCurrency}
                  onChange={(e) => setRateFromCurrency(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {secondaryOptions.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="rate-value-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  1 {rateFromCurrency} = ({baseCode})
                </label>
                <input
                  id="rate-value-input"
                  type="text"
                  inputMode="decimal"
                  value={rateInput}
                  onChange={(e) => {
                    setRateInput(e.target.value);
                    if (rateError) setRateError(null);
                  }}
                  placeholder="Exchange rate"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="rate-note-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Rate Note (optional)
                </label>
                <input
                  id="rate-note-input"
                  type="text"
                  value={rateNote}
                  onChange={(e) => setRateNote(e.target.value)}
                  placeholder="Rate note"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            {rateError && (
              <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
                {rateError}
              </p>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="submit"
                disabled={!canEditBusiness}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save Exchange Rate</span>
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Minor-Unit Conversion Preview
              </h3>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="calc-currency-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Source Currency
                </label>
                <select
                  id="calc-currency-select"
                  value={calcFromCurrency}
                  onChange={(e) => setCalcFromCurrency(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {currencyPreferences.acceptedCurrencyCodes.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="calc-amount-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Amount
                </label>
                <input
                  id="calc-amount-input"
                  type="text"
                  inputMode="decimal"
                  value={calcAmount}
                  onChange={(e) => setCalcAmount(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="mt-4 border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
              {conversionPreview ? (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Converted to {baseCode}
                  </span>
                  <span className="font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {conversionPreview.inputFormatted} = {conversionPreview.outputFormatted}
                  </span>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Configure a manual exchange rate for {calcFromCurrency} to {baseCode} above to
                  preview conversions.
                </p>
              )}
            </div>
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          Exchange Rate History
        </h3>

        {currencyPreferences.rateHistory.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            No manual exchange rates logged yet. Save a rate pair above to create an audit trail.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Pair</th>
                  <th className="px-4 py-2.5 text-right font-medium">Rate</th>
                  <th className="px-4 py-2.5 font-medium">Source</th>
                  <th className="px-4 py-2.5 font-medium">Note</th>
                  <th className="py-2.5 pl-4 text-right font-medium">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {currencyPreferences.rateHistory.map((item) => (
                  <tr key={item.id} className="h-10 text-slate-700 dark:text-slate-300">
                    <td className="py-2.5 pr-4 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {item.fromCurrency} / {item.toCurrency}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.rate}
                    </td>
                    <td className="px-4 py-2.5 capitalize whitespace-nowrap">{item.source}</td>
                    <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                      {item.note ?? '—'}
                    </td>
                    <td className="py-2.5 pl-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(item.updatedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
