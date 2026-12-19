import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Pill,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import type {
  InventoryBatchRecord,
  PharmacyMedicineRecord,
  PharmacyPrescriptionRecord,
  ProductRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { formatMinorUnits } from '../../utils/currency';

interface PharmacyModuleViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
  onInventoryMutated: () => void;
}

export const PharmacyModuleView: React.FC<PharmacyModuleViewProps> = ({
  activeBusiness,
  currencyCode,
  onInventoryMutated,
}) => {
  const canCreate = activeBusiness.permissions.includes('create_records');
  const canEdit = activeBusiness.permissions.includes('edit_records');

  const [medicines, setMedicines] = useState<PharmacyMedicineRecord[]>([]);
  const [prescriptions, setPrescriptions] = useState<PharmacyPrescriptionRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [batches, setBatches] = useState<InventoryBatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [medProductId, setMedProductId] = useState('');
  const [genericName, setGenericName] = useState('');
  const [brandName, setBrandName] = useState('');
  const [dosageForm, setDosageForm] = useState('Tablet');
  const [strength, setStrength] = useState('');
  const [requiresRx, setRequiresRx] = useState(true);
  const [controlledSchedule, setControlledSchedule] = useState('');
  const defaultStorageInstructions = 'Store below 25°C, dry place';
  const [clinicalNotes, setClinicalNotes] = useState('');

  const [branchId, setBranchId] = useState(
    activeBusiness.branchId ?? activeBusiness.branches[0]?.id ?? ''
  );
  const [rxNumber, setRxNumber] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientPhone, setPatientPhone] = useState('');
  const [prescriberName, setPrescriberName] = useState('');
  const [prescriberLicense, setPrescriberLicense] = useState('');
  const [rxProductId, setRxProductId] = useState('');
  const [rxBatchId, setRxBatchId] = useState('');
  const [rxQty, setRxQty] = useState('1');
  const [rxNotes, setRxNotes] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [pharmRes, prodRes, batchRes] = await Promise.all([
        apiClient.getPharmacyOverview(activeBusiness.businessId),
        apiClient.getProducts(activeBusiness.businessId),
        apiClient.getBatches(activeBusiness.businessId),
      ]);
      setMedicines(pharmRes.medicines);
      setPrescriptions(pharmRes.prescriptions);
      setProducts(prodRes.products);
      setBatches(batchRes.batches);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pharmacy catalog & dispensing log.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const matchingBatches = batches.filter(
    (b) => b.branchId === branchId && b.productId === rxProductId && b.quantity > 0
  );

  const handleSaveMedicine = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!medProductId || genericName.trim().length < 2) return;
    setError('');
    setNotice('');
    try {
      const res = await apiClient.upsertPharmacyMedicine(activeBusiness.businessId, {
        productId: medProductId,
        genericName: genericName.trim(),
        brandName: brandName.trim(),
        dosageForm: dosageForm.trim() || 'Tablet',
        strength: strength.trim(),
        requiresPrescription: requiresRx,
        controlledSchedule: controlledSchedule.trim(),
        storageInstructions: defaultStorageInstructions,
        clinicalNotes: clinicalNotes.trim(),
      });
      setGenericName('');
      setBrandName('');
      setStrength('');
      setControlledSchedule('');
      setClinicalNotes('');
      setNotice(
        res.updated
          ? 'Medicine clinical metadata updated.'
          : 'Medicine registered in pharmacy catalog.'
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save medicine metadata.');
    }
  };

  const handleDispenseRx = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!branchId || !rxProductId || patientName.trim().length < 2 || prescriberName.trim().length < 2) {
      return;
    }
    setError('');
    setNotice('');
    try {
      const res = await apiClient.dispensePharmacyPrescription(activeBusiness.businessId, {
        branchId,
        rxNumber: rxNumber.trim() || undefined,
        patientName: patientName.trim(),
        patientPhone: patientPhone.trim(),
        prescriberName: prescriberName.trim(),
        prescriberLicense: prescriberLicense.trim(),
        productId: rxProductId,
        batchId: rxBatchId || null,
        quantityDispensed: Math.max(1, Number(rxQty || 1)),
        notes: rxNotes.trim(),
      });
      setRxNumber('');
      setPatientName('');
      setPatientPhone('');
      setRxBatchId('');
      setRxQty('1');
      setRxNotes('');
      setNotice(
        `Prescription ${res.rxNumber} dispensed and deducted from branch inventory ledger.`
      );
      await loadData();
      onInventoryMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to dispense prescription.');
    }
  };

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Healthcare Vertical · Pharmacy Dispensary
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Medicine Catalog, Batch Expiry &amp; Prescription Dispensing
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Track generic/brand formulations, dosage strength, Rx requirements, batch expiration validation, and audited dispensing records.
          </p>
        </div>

        <select
          aria-label="Dispensary branch"
          value={branchId}
          onChange={(e) => {
            setBranchId(e.target.value);
            setRxBatchId('');
          }}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          {activeBusiness.branches.map((b) => (
            <option key={b.id} value={b.id}>
              Branch: {b.branchName}
            </option>
          ))}
        </select>
      </section>

      <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <span className="font-semibold">Clinical Verification Safeguard:</span> Inventory records, batch expiry dates, and prescription logs do not replace licensed pharmacist verification, dosage screening, or drug-interaction clinical judgment.
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">

        {canCreate && (
          <form
            onSubmit={handleDispenseRx}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <ClipboardCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Dispense Prescription (Rx)
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                aria-label="Prescription Rx number"
                value={rxNumber}
                onChange={(e) => setRxNumber(e.target.value)}
                placeholder="Rx # (Auto if blank)"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="text"
                required
                aria-label="Patient full name"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="Patient name *"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                aria-label="Prescriber name"
                value={prescriberName}
                onChange={(e) => setPrescriberName(e.target.value)}
                placeholder="Prescriber / Doctor *"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="text"
                aria-label="Prescriber license number"
                value={prescriberLicense}
                onChange={(e) => setPrescriberLicense(e.target.value)}
                placeholder="Prescriber license #"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="rx-product" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Medicine Product *
              </label>
              <select
                id="rx-product"
                required
                value={rxProductId}
                onChange={(e) => {
                  setRxProductId(e.target.value);
                  setRxBatchId('');
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="">Select stocked medicine...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label htmlFor="rx-batch" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Batch &amp; Expiry Traceability
                </label>
                <select
                  id="rx-batch"
                  value={rxBatchId}
                  onChange={(e) => setRxBatchId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Branch Pool (No batch lock)</option>
                  {matchingBatches.map((b) => {
                    const isExpired = b.expiryDate ? b.expiryDate < todayIso : false;
                    return (
                      <option key={b.id} value={b.id}>
                        {b.batchNumber} (Qty {b.quantity}
                        {b.expiryDate ? ` · Exp ${b.expiryDate}` : ''}
                        {isExpired ? ' EXPIRED' : ''})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label htmlFor="rx-qty" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Qty *
                </label>
                <input
                  id="rx-qty"
                  type="number"
                  min={1}
                  required
                  value={rxQty}
                  onChange={(e) => setRxQty(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <input
              type="text"
              aria-label="Dosage or pharmacist counseling notes"
              value={rxNotes}
              onChange={(e) => setRxNotes(e.target.value)}
              placeholder="Dosage / counseling notes"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dispense &amp; Deduct Stock</span>
            </button>
          </form>
        )}

        <section
          className={`space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${
            canCreate ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <Pill className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pharmacy Medicine Catalog ({medicines.length})
            </h3>
          </div>

          {canEdit && (
            <form
              onSubmit={handleSaveMedicine}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60"
            >
              <select
                required
                aria-label="Link inventory product"
                value={medProductId}
                onChange={(e) => setMedProductId(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">Link Catalog Product *</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                aria-label="Generic medicine name"
                value={genericName}
                onChange={(e) => setGenericName(e.target.value)}
                placeholder="Generic name *"
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="text"
                aria-label="Brand name"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="Brand name"
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="text"
                aria-label="Dosage form"
                value={dosageForm}
                onChange={(e) => setDosageForm(e.target.value)}
                placeholder="Tablet / Syrup / Capsule"
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="text"
                aria-label="Strength"
                value={strength}
                onChange={(e) => setStrength(e.target.value)}
                placeholder="Strength"
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={requiresRx}
                    onChange={(e) => setRequiresRx(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Rx Only</span>
                </label>
                <button
                  type="submit"
                  className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Save Medicine
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <p className="py-6 text-xs text-slate-500">Loading pharmacy catalog...</p>
          ) : medicines.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No pharmacy formulations linked yet. Link stocked products above to add dosage, generic names, and Rx flags.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                    <th className="py-2 pr-3 font-medium">Generic / Brand</th>
                    <th className="px-3 py-2 font-medium">Form &amp; Strength</th>
                    <th className="px-3 py-2 font-medium">Control</th>
                    <th className="px-3 py-2 text-right font-medium">Price</th>
                    <th className="py-2 pl-3 text-right font-medium">Stock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {medicines.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {m.genericName}
                          {m.brandName ? ` (${m.brandName})` : ''}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {m.productName} · {m.sku}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        {m.dosageForm} {m.strength}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={
                            m.requiresPrescription
                              ? 'font-semibold text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {m.requiresPrescription ? 'Prescription (Rx)' : 'OTC'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {formatMinorUnits(m.sellingPriceMinor, currencyCode)}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums">
                        <span
                          className={
                            m.totalStock <= m.reorderLevel
                              ? 'text-red-600 dark:text-red-400'
                              : ''
                          }
                        >
                          {m.totalStock}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Dispensed Prescriptions Log ({prescriptions.length})
        </h3>
        {prescriptions.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">
            No prescriptions dispensed yet.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">Rx Number</th>
                  <th className="px-3 py-2 font-medium">Patient</th>
                  <th className="px-3 py-2 font-medium">Prescriber</th>
                  <th className="px-3 py-2 font-medium">Medicine / Batch</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="py-2 pl-3 text-right font-medium">Dispensed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {prescriptions.map((rx) => (
                  <tr key={rx.id}>
                    <td className="py-2.5 pr-3 font-mono font-semibold">{rx.rxNumber}</td>
                    <td className="px-3 py-2.5">{rx.patientName}</td>
                    <td className="px-3 py-2.5">
                      {rx.prescriberName}
                      {rx.prescriberLicense ? ` (${rx.prescriberLicense})` : ''}
                    </td>
                    <td className="px-3 py-2.5">
                      <div>{rx.genericName || rx.productName}</div>
                      {rx.batchNumber && (
                        <div className="font-mono text-[10px] text-slate-500">
                          Batch: {rx.batchNumber}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
                      {rx.quantityDispensed}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-[11px] text-slate-500">
                      {new Date(rx.dispensedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {batches.some((b) => b.expiryDate && b.quantity > 0 && b.expiryDate < todayIso) && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            One or more inventory batches are past expiry date and automatically blocked from prescription dispensing.
          </span>
        </div>
      )}
    </div>
  );
};
