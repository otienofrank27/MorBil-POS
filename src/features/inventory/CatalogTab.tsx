import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Barcode,
  Camera,
  Download,
  Edit3,
  PackagePlus,
  Plus,
  Search,
  Tags,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  BarcodeFormat,
  BarcodeScannerSettings,
  BranchRecord,
  ProductCategoryRecord,
  ProductRecord,
  SupplierRecord,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import {
  generateCode128Value,
  generateEan13Barcode,
  isDuplicateBarcodeInBusiness,
  lookupBarcodeLocally,
  lookupBarcodeOffline,
  saveOfflineBarcodeIndex,
} from '../../services/hardware/barcodeScannerService';
import { DEFAULT_SCANNER_SETTINGS } from '../../services/hardware/hardwareSettingsService';
import { CameraBarcodeModal } from '../../components/hardware/CameraBarcodeModal';
import { ProductBarcodesModal } from '../../components/hardware/ProductBarcodesModal';
import { BarcodeLabelModal } from '../../components/hardware/BarcodeLabelModal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import {
  formatMinorUnits,
  fromMinorUnits,
  getCurrencyByCode,
  toMinorUnits,
} from '../../utils/currency';
import {
  calculateProductMargin,
  classifyStockHealth,
  normalizeBarcode,
  normalizeSku,
  parseProductsCsv,
  serializeProductsToCsv,
} from '../../utils/inventory';

interface CatalogTabProps {
  businessId: string;
  branches: BranchRecord[];
  currencyCode: string;
  products: ProductRecord[];
  categories: ProductCategoryRecord[];
  suppliers: SupplierRecord[];
  scannerSettings?: BarcodeScannerSettings;
  canEditCatalog: boolean;
  canManageStock: boolean;
  canDeleteCatalog: boolean;
  onError: (message: string) => void;
  onDataChanged: (notice?: string) => Promise<void>;
}

interface VariantDraft {
  key: string;
  variantName: string;
  sku: string;
  barcode: string;
  costDecimal: string;
  sellingDecimal: string;
  wholesaleDecimal: string;
}

export const CatalogTab: React.FC<CatalogTabProps> = ({
  businessId,
  branches,
  currencyCode,
  products,
  categories,
  suppliers,
  scannerSettings,
  canEditCatalog,
  canManageStock,
  canDeleteCatalog,
  onError,
  onDataChanged,
}) => {
  const currency = getCurrencyByCode(currencyCode);
  const decimalPlaces = currency.decimalPlaces;
  const effectiveScanner = scannerSettings ?? DEFAULT_SCANNER_SETTINGS;

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock'>('all');
  const [scanHighlightId, setScanHighlightId] = useState<string | null>(null);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importBranchId, setImportBranchId] = useState(branches[0]?.id ?? '');
  const [importing, setImporting] = useState(false);

  const [barcodeImportOpen, setBarcodeImportOpen] = useState(false);
  const [barcodeCsvText, setBarcodeCsvText] = useState('');
  const [importingBarcodes, setImportingBarcodes] = useState(false);

  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [barcodeModalProductId, setBarcodeModalProductId] = useState<string | null>(null);
  const [labelModalProducts, setLabelModalProducts] = useState<ProductRecord[] | null>(null);

  const [archiveTarget, setArchiveTarget] = useState<ProductRecord | null>(null);

  const barcodeModalProduct = useMemo(
    () => products.find((p) => p.id === barcodeModalProductId) ?? null,
    [products, barcodeModalProductId]
  );

  useEffect(() => {
    if (businessId) {
      saveOfflineBarcodeIndex(businessId, products);
    }
  }, [businessId, products]);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [description, setDescription] = useState('');
  const [costDecimal, setCostDecimal] = useState('0');
  const [sellingDecimal, setSellingDecimal] = useState('0');
  const [wholesaleDecimal, setWholesaleDecimal] = useState('0');
  const [taxPercent, setTaxPercent] = useState('0');
  const [taxCategory, setTaxCategory] = useState<'standard' | 'zero_rated' | 'exempt' | 'custom'>('exempt');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [openingQuantity, setOpeningQuantity] = useState('0');
  const [openingBranchId, setOpeningBranchId] = useState(branches[0]?.id ?? '');
  const [trackBatches, setTrackBatches] = useState(false);
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [variants, setVariants] = useState<VariantDraft[]>([]);

  const resetForm = () => {
    setEditingProduct(null);
    setName('');
    setBrand('');
    setImageDataUrl('');
    setSku('');
    setBarcode('');
    setCategoryId('');
    setSupplierId('');
    setUnit('pcs');
    setDescription('');
    setCostDecimal(decimalPlaces === 0 ? '0' : '0.00');
    setSellingDecimal(decimalPlaces === 0 ? '0' : '0.00');
    setWholesaleDecimal(decimalPlaces === 0 ? '0' : '0.00');
    setTaxPercent('0');
    setTaxCategory('exempt');
    setReorderLevel('5');
    setOpeningQuantity('0');
    setOpeningBranchId(branches[0]?.id ?? '');
    setTrackBatches(false);
    setBatchNumber('');
    setExpiryDate('');
    setVariants([]);
  };

  const openCreateForm = () => {
    resetForm();
    setImportOpen(false);
    setFormOpen(true);
  };

  const openEditForm = (product: ProductRecord) => {
    setEditingProduct(product);
    setName(product.name);
    setBrand(product.brand ?? '');
    setImageDataUrl(product.imageDataUrl ?? '');
    setSku(product.sku);
    setBarcode(product.barcode);
    setCategoryId(product.categoryId ?? '');
    setSupplierId(product.supplierId ?? '');
    setUnit(product.unit);
    setDescription(product.description);
    setCostDecimal(fromMinorUnits(product.costMinor, decimalPlaces));
    setSellingDecimal(fromMinorUnits(product.sellingPriceMinor, decimalPlaces));
    setWholesaleDecimal(fromMinorUnits(product.wholesalePriceMinor, decimalPlaces));
    setTaxPercent(String(product.taxRateBps / 100));
    setTaxCategory(product.taxCategory);
    setReorderLevel(String(product.reorderLevel));
    setOpeningQuantity('0');
    setTrackBatches(product.trackBatches);
    setBatchNumber('');
    setExpiryDate('');
    setVariants([]);
    setImportOpen(false);
    setFormOpen(true);
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && (p.categoryId ?? '') !== categoryFilter) {
        return false;
      }
      const health = classifyStockHealth(p.totalStock, p.reorderLevel);
      if (stockFilter !== 'all' && health !== stockFilter) {
        return false;
      }
      if (!q) return true;
      const matchMain =
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q);
      const matchVariant = p.variants.some(
        (v) =>
          v.variantName.toLowerCase().includes(q) ||
          v.sku.toLowerCase().includes(q) ||
          v.barcode.toLowerCase().includes(q)
      );
      const matchAdditional = (p.additionalBarcodes ?? []).some((b) =>
        b.barcode.toLowerCase().includes(q)
      );
      return matchMain || matchVariant || matchAdditional;
    });
  }, [products, searchQuery, categoryFilter, stockFilter]);

  const handleCatalogScanMatch = useCallback(
    (code: string) => {
      const normalized = normalizeBarcode(code);
      if (!normalized) return;
      setSearchQuery(normalized);
      const match =
        lookupBarcodeLocally(products, normalized) ??
        lookupBarcodeOffline(businessId, normalized);
      if (match) {
        setScanHighlightId(match.product.id);
        setScanFeedback(null);
      } else {
        setScanHighlightId(null);
        setScanFeedback(`No registered product found for barcode "${normalized}".`);
      }
    },
    [products, businessId]
  );

  const { handleCameraScan, handleManualScan } = useBarcodeScanner({
    settings: effectiveScanner,
    enabled:
      !formOpen &&
      !importOpen &&
      !barcodeImportOpen &&
      !barcodeModalProductId &&
      !labelModalProducts &&
      !cameraModalOpen,
    onScanCode: (code) => {
      handleCatalogScanMatch(code);
    },
    onInvalidScan: (_raw, reason) => {
      setScanFeedback(reason);
    },
  });

  const handleProductCameraScan = (code: string, format: BarcodeFormat) => {
    if (!formOpen) {
      handleCameraScan(code, format);
      return;
    }

    const normalized = normalizeBarcode(code);
    setBarcode(normalized);
    const match =
      lookupBarcodeLocally(products, normalized) ??
      lookupBarcodeOffline(businessId, normalized);
    setScanFeedback(
      match
        ? `Barcode belongs to existing product "${match.product.name}".`
        : `Barcode ${normalized} captured.`
    );
    setCameraModalOpen(false);
  };

  const handleProductImageChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type) || file.size > 2 * 1024 * 1024) {
      onError('Choose a PNG, JPEG, or WebP image no larger than 2 MB.');
      return;
    }

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid image.'));
        reader.onerror = () => reject(new Error('Unable to read product image.'));
        reader.readAsDataURL(file);
      });
      setImageDataUrl(dataUrl);
      onError('');
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Unable to read product image.');
    }
  };

  const handleProductBarcodeKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const normalized = normalizeBarcode(barcode);
      const match = lookupBarcodeLocally(products, normalized) ?? lookupBarcodeOffline(businessId, normalized);
      if (normalized) {
        setScanFeedback(
          match
            ? `Barcode belongs to existing product "${match.product.name}".`
            : `Barcode ${normalized} captured.`
        );
      }
    }
  };

  const handleBarcodeEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    if (!searchQuery.trim()) return;
    event.preventDefault();
    handleManualScan(searchQuery);
  };

  const marginPreview = useMemo(() => {
    try {
      const cost = toMinorUnits(costDecimal || '0', decimalPlaces);
      const sell = toMinorUnits(sellingDecimal || '0', decimalPlaces);
      return calculateProductMargin(cost, sell);
    } catch {
      return { profitMinor: 0, marginPercent: null };
    }
  }, [costDecimal, sellingDecimal, decimalPlaces]);

  const handleAddVariantRow = () => {
    setVariants((prev) => [
      ...prev,
      {
        key: `var_${Date.now()}_${prev.length}`,
        variantName: '',
        sku: sku ? `${normalizeSku(sku)}-V${prev.length + 1}` : '',
        barcode: '',
        costDecimal: costDecimal || '0',
        sellingDecimal: sellingDecimal || '0',
        wholesaleDecimal: wholesaleDecimal || '0',
      },
    ]);
  };

  const handleSaveProduct = async (event: React.FormEvent) => {
    event.preventDefault();
    onError('');

    let costMinor = 0;
    let sellingPriceMinor = 0;
    let wholesalePriceMinor = 0;
    try {
      costMinor = toMinorUnits(costDecimal || '0', decimalPlaces);
      sellingPriceMinor = toMinorUnits(sellingDecimal || '0', decimalPlaces);
      wholesalePriceMinor = toMinorUnits(wholesaleDecimal || '0', decimalPlaces);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Enter valid monetary prices.');
      return;
    }

    const parsedTax = Number(taxPercent || '0');
    const taxRateBps =
      taxCategory === 'standard'
        ? 1600
        : taxCategory === 'zero_rated' || taxCategory === 'exempt'
          ? 0
          : Number.isFinite(parsedTax) && parsedTax >= 0 && parsedTax <= 100
            ? Math.round(parsedTax * 100)
            : -1;
    const reorderNum = Number(reorderLevel);
    const openingNum = Number(openingQuantity);

    if (taxRateBps < 0) {
      onError('Tax percentage must be between 0 and 100.');
      return;
    }
    if (!Number.isInteger(reorderNum) || reorderNum < 0) {
      onError('Reorder level must be a non-negative whole number.');
      return;
    }
    if (!editingProduct && (!Number.isInteger(openingNum) || openingNum < 0)) {
      onError('Opening stock quantity must be a non-negative whole number.');
      return;
    }

    const normalizedPrimaryBarcode = normalizeBarcode(barcode);
    if (normalizedPrimaryBarcode) {
      const dup = isDuplicateBarcodeInBusiness(
        products,
        normalizedPrimaryBarcode,
        editingProduct?.id
      );
      if (dup.duplicate) {
        onError(
          `Duplicate barcode "${normalizedPrimaryBarcode}" is already registered to "${dup.productName}" in this business.`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      if (editingProduct) {
        await apiClient.updateProduct(businessId, editingProduct.id, {
          name: name.trim(),
          brand: brand.trim(),
          imageDataUrl,
          barcode: normalizeBarcode(barcode),
          categoryId: categoryId || null,
          supplierId: supplierId || null,
          unit: unit.trim() || 'pcs',
          description: description.trim(),
          costMinor,
          sellingPriceMinor,
          wholesalePriceMinor,
          taxRateBps,
          taxCategory,
          reorderLevel: reorderNum,
        });
        setFormOpen(false);
        resetForm();
        await onDataChanged(`Updated "${name.trim()}" in product catalog.`);
      } else {
        const mappedVariants = variants.map((v) => ({
          variantName: v.variantName.trim(),
          sku: normalizeSku(v.sku),
          barcode: normalizeBarcode(v.barcode),
          costMinor: toMinorUnits(v.costDecimal || '0', decimalPlaces),
          sellingPriceMinor: toMinorUnits(v.sellingDecimal || '0', decimalPlaces),
          wholesalePriceMinor: toMinorUnits(v.wholesaleDecimal || '0', decimalPlaces),
        }));

        await apiClient.createProduct(businessId, {
          name: name.trim(),
          brand: brand.trim(),
          imageDataUrl,
          sku: normalizeSku(sku),
          barcode: normalizeBarcode(barcode),
          categoryId: categoryId || null,
          supplierId: supplierId || null,
          unit: unit.trim() || 'pcs',
          description: description.trim(),
          costMinor,
          sellingPriceMinor,
          wholesalePriceMinor,
          taxRateBps,
          taxCategory,
          reorderLevel: reorderNum,
          openingQuantity: canManageStock ? openingNum : 0,
          openingBranchId: openingBranchId || branches[0]?.id || null,
          trackBatches,
          batchNumber: batchNumber.trim() || undefined,
          expiryDate: expiryDate.trim() || null,
          variants: mappedVariants,
        });
        setFormOpen(false);
        resetForm();
        await onDataChanged(`Registered "${name.trim()}" (${normalizeSku(sku)}) in catalog.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    onError('');
    try {
      await apiClient.archiveProduct(businessId, archiveTarget.id);
      const archivedName = archiveTarget.name;
      setArchiveTarget(null);
      await onDataChanged(`Archived "${archivedName}" from active catalog.`);
    } catch (err) {
      setArchiveTarget(null);
      onError(err instanceof Error ? err.message : 'Unable to archive product.');
    }
  };

  const handleExportCsv = () => {
    const csv = serializeProductsToCsv(
      filteredProducts.map((p) => ({
        name: p.name,
        sku: p.sku,
        barcode: p.barcode,
        categoryName: p.categoryName,
        unit: p.unit,
        costFormatted: fromMinorUnits(p.costMinor, decimalPlaces),
        sellingFormatted: fromMinorUnits(p.sellingPriceMinor, decimalPlaces),
        wholesaleFormatted: fromMinorUnits(p.wholesalePriceMinor, decimalPlaces),
        reorderLevel: p.reorderLevel,
        totalStock: p.totalStock,
      }))
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `morbil-products-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const parsedCsv = useMemo(() => {
    if (!csvText.trim()) return null;
    const parsed = parseProductsCsv(csvText);
    const errors = [...parsed.errors];
    for (const [index, row] of parsed.rows.entries()) {
      if (products.some((product) => product.sku.toUpperCase() === row.sku.toUpperCase())) {
        errors.push(`Product row ${index + 2}: SKU "${row.sku}" already exists.`);
      }
      if (
        row.barcode &&
        isDuplicateBarcodeInBusiness(products, row.barcode).duplicate
      ) {
        errors.push(`Product row ${index + 2}: barcode "${row.barcode}" already exists.`);
      }
    }
    return { ...parsed, errors };
  }, [csvText, products]);

  const downloadProductTemplate = () => {
    const template = [
      'name,brand,sku,barcode,category,unit,cost,selling_price,wholesale_price,reorder_level,opening_stock',
      '"Example Product",Example Brand,SKU-001,,General,pcs,0,0,0,5,0',
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([template], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'morbil-product-import-template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCsvFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  };

  const handleRunCsvImport = async () => {
    if (!parsedCsv || parsedCsv.rows.length === 0 || parsedCsv.errors.length > 0) {
      onError('Resolve the product import validation errors before importing.');
      return;
    }
    onError('');
    setImporting(true);
    try {
      const payloadRows = parsedCsv.rows.map((r) => ({
        name: r.name,
        brand: r.brand,
        sku: r.sku,
        barcode: r.barcode,
        categoryName: r.categoryName,
        unit: r.unit,
        costMinor: toMinorUnits(r.costDecimal, decimalPlaces),
        sellingPriceMinor: toMinorUnits(r.sellingDecimal, decimalPlaces),
        wholesalePriceMinor: toMinorUnits(r.wholesaleDecimal, decimalPlaces),
        reorderLevel: r.reorderLevel,
        openingQuantity: canManageStock ? r.openingQuantity : 0,
      }));

      const res = await apiClient.importProductsCsv(businessId, {
        branchId: importBranchId || branches[0]?.id || null,
        rows: payloadRows,
      });

      setImportOpen(false);
      setCsvText('');
      const skipNote =
        res.skippedSkus.length > 0 ? ` (${res.skippedSkus.length} duplicate SKUs skipped)` : '';
      await onDataChanged(`Imported ${res.importedCount} products${skipNote}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to import CSV catalog.');
    } finally {
      setImporting(false);
    }
  };

  const handleExportBarcodesCsv = () => {
    const lines = ['sku,variant_sku,barcode,format,label'];
    for (const p of filteredProducts) {
      if (p.barcode) {
        lines.push(`${p.sku},,${p.barcode},AUTO,Primary`);
      }
      for (const v of p.variants) {
        if (v.barcode) {
          lines.push(`${p.sku},${v.sku},${v.barcode},AUTO,${v.variantName}`);
        }
      }
      for (const extra of p.additionalBarcodes ?? []) {
        const varSku = extra.variantId
          ? p.variants.find((v) => v.id === extra.variantId)?.sku ?? ''
          : '';
        lines.push(
          `${p.sku},${varSku},${extra.barcode},${extra.format},${(extra.label || '').replace(/,/g, ' ')}`
        );
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `morbil-barcodes-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleRunBarcodeCsvImport = async () => {
    const lines = barcodeCsvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      onError('Provide CSV rows before importing barcodes.');
      return;
    }
    const startIdx = lines[0].toLowerCase().includes('barcode') && lines[0].toLowerCase().includes('sku') ? 1 : 0;
    const rows: Array<{
      sku: string;
      variantSku?: string;
      barcode: string;
      format?: BarcodeFormat;
      label?: string;
    }> = [];
    for (let i = startIdx; i < lines.length; i += 1) {
      const cols = lines[i].split(',').map((c) => c.trim());
      if (cols.length < 3 || !cols[0] || !cols[2]) continue;
      rows.push({
        sku: cols[0],
        variantSku: cols[1] || undefined,
        barcode: cols[2],
        format: (cols[3] as BarcodeFormat) || 'AUTO',
        label: cols[4] || '',
      });
    }
    if (rows.length === 0) {
      onError('No valid barcode rows found. Expected columns: sku,variant_sku,barcode,format,label');
      return;
    }

    onError('');
    setImportingBarcodes(true);
    try {
      const res = await apiClient.importBarcodesCsv(businessId, rows);
      setBarcodeImportOpen(false);
      setBarcodeCsvText('');
      const notes: string[] = [];
      if (res.skippedDuplicates.length > 0) {
        notes.push(`${res.skippedDuplicates.length} duplicate(s) skipped`);
      }
      if (res.notFoundSkus.length > 0) {
        notes.push(`${res.notFoundSkus.length} unknown SKU(s)`);
      }
      const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
      await onDataChanged(`Imported ${res.importedCount} barcode association(s)${suffix}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to import barcode associations.');
    } finally {
      setImportingBarcodes(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <label htmlFor="catalog-search-input" className="sr-only">
              Search products by name, SKU, or barcode
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="catalog-search-input"
              data-barcode-input="true"
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setScanHighlightId(null);
                setScanFeedback(null);
              }}
              onKeyDown={handleBarcodeEnter}
              placeholder="Search name, SKU, or scan barcode (Enter)..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-9 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-emerald-500"
            />
            <Barcode
              className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
          </div>

          {effectiveScanner.cameraEnabled && (
            <button
              type="button"
              onClick={() => setCameraModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Camera Scan</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            <label htmlFor="catalog-category-filter" className="sr-only">
              Filter by category
            </label>
            <select
              id="catalog-category-filter"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>

            <label htmlFor="catalog-stock-filter" className="sr-only">
              Filter by stock status
            </label>
            <select
              id="catalog-stock-filter"
              value={stockFilter}
              onChange={(e) =>
                setStockFilter(
                  e.target.value as 'all' | 'in_stock' | 'low_stock' | 'out_of_stock'
                )
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">All Stock Levels</option>
              <option value="in_stock">In Stock</option>
              <option value="low_stock">Low Stock</option>
              <option value="out_of_stock">Out of Stock</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLabelModalProducts(filteredProducts)}
            disabled={filteredProducts.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Tags className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Batch Labels</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredProducts.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>

          {canEditCatalog && (
            <>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setImportOpen(false);
                  setBarcodeImportOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <Barcode className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Barcodes CSV</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setBarcodeImportOpen(false);
                  setImportOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Import CSV</span>
              </button>

              <button
                type="button"
                onClick={openCreateForm}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-600 whitespace-nowrap shrink-0"
              >
                <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Product</span>
              </button>
            </>
          )}
        </div>
      </section>

      {scanFeedback && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
        >
          <span>{scanFeedback}</span>
          <button
            type="button"
            onClick={() => setScanFeedback(null)}
            className="font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {barcodeImportOpen && canEditCatalog && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Non-Destructive Barcode CSV Import &amp; Export
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Associate additional barcodes or variation codes by SKU without overwriting existing product records or existing barcodes. Columns: sku, variant_sku, barcode, format, label.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBarcodeImportOpen(false)}
              aria-label="Close barcode CSV import"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleExportBarcodesCsv}
                  disabled={filteredProducts.length === 0}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Export Barcodes CSV</span>
                </button>
              </div>
              <button
                type="button"
                disabled={importingBarcodes || !barcodeCsvText.trim()}
                onClick={() => void handleRunBarcodeCsvImport()}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {importingBarcodes ? 'Importing...' : 'Import Barcodes'}
              </button>
            </div>

            <textarea
              aria-label="Barcode CSV content"
              rows={4}
              value={barcodeCsvText}
              onChange={(e) => setBarcodeCsvText(e.target.value)}
              placeholder="sku,variant_sku,barcode,format,label"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
        </section>
      )}

      {importOpen && canEditCatalog && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Bulk CSV Product Import
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Use the CSV template in Excel or another spreadsheet editor, then upload or paste it. Required columns: name, sku. Optional: brand, barcode, category, unit, cost, selling_price, wholesale_price, reorder_level, opening_stock.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              aria-label="Close CSV import"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={downloadProductTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download CSV Template</span>
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Choose CSV File</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => void handleCsvFileUpload(e)}
                    className="sr-only"
                  />
                </label>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="csv-import-branch" className="text-xs text-slate-600 dark:text-slate-400">
                  Opening Stock Branch:
                </label>
                <select
                  id="csv-import-branch"
                  value={importBranchId}
                  onChange={(e) => setImportBranchId(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="csv-raw-textarea" className="sr-only">
                CSV content
              </label>
              <textarea
                id="csv-raw-textarea"
                rows={5}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="name,sku,barcode,category,unit,cost,selling_price,wholesale_price,reorder_level,opening_stock"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
            </div>

            {parsedCsv && (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-slate-700 dark:text-slate-300">
                    Preview: <span className="font-semibold tabular-nums">{parsedCsv.rows.length}</span> valid product rows
                    {parsedCsv.errors.length > 0 && (
                      <span className="ml-2 text-red-600 dark:text-red-400">
                        · {parsedCsv.errors.length} issue(s); import is blocked
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={importing || parsedCsv.rows.length === 0 || parsedCsv.errors.length > 0}
                    onClick={() => void handleRunCsvImport()}
                    className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {importing ? 'Importing...' : `Import ${parsedCsv.rows.length} Products`}
                  </button>
                </div>
                {parsedCsv.errors.length > 0 && (
                  <ul className="max-h-28 list-inside list-disc space-y-1 overflow-y-auto text-red-700 dark:text-red-400">
                    {parsedCsv.errors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}
                  </ul>
                )}
                {parsedCsv.rows.length > 0 && (
                  <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-white text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                        <tr>
                          <th className="px-2 py-1.5 font-medium">Product</th>
                          <th className="px-2 py-1.5 font-medium">SKU</th>
                          <th className="px-2 py-1.5 font-medium">Barcode</th>
                          <th className="px-2 py-1.5 text-right font-medium">Opening Stock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {parsedCsv.rows.slice(0, 5).map((row) => (
                          <tr key={row.sku}>
                            <td className="px-2 py-1.5">{row.name}</td>
                            <td className="px-2 py-1.5 font-mono">{row.sku}</td>
                            <td className="px-2 py-1.5 font-mono">{row.barcode || '—'}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums">{row.openingQuantity}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {parsedCsv.rows.length > 5 && (
                      <p className="border-t border-slate-200 px-2 py-1.5 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        Showing 5 of {parsedCsv.rows.length} valid rows.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {formOpen && canEditCatalog && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingProduct ? `Edit Product — ${editingProduct.name}` : 'Register New Product'}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Prices are stored in exact integer minor units for {currencyCode}. SKUs are normalized automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                resetForm();
              }}
              aria-label="Close product form"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSaveProduct(e)} className="mt-5 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">
                <label htmlFor="prod-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Product Name *
                </label>
                <input
                  id="prod-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Product name"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="prod-brand" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Brand
                </label>
                <input
                  id="prod-brand"
                  type="text"
                  maxLength={80}
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Optional brand"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="prod-sku" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  SKU *
                </label>
                <input
                  id="prod-sku"
                  type="text"
                  required
                  disabled={Boolean(editingProduct)}
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="Product SKU"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="prod-barcode" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Barcode (EAN / UPC / 128)
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setBarcode(generateEan13Barcode(sku))}
                      className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      <Wand2 className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>EAN-13</span>
                    </button>
                    <span aria-hidden="true" className="text-[10px] text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setBarcode(generateCode128Value(sku || name))}
                      className="text-[10px] font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Code 128
                    </button>
                    {effectiveScanner.cameraEnabled && (
                      <button
                        type="button"
                        onClick={() => setCameraModalOpen(true)}
                        className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        <Camera className="h-2.5 w-2.5" aria-hidden="true" />
                        Scan
                      </button>
                    )}
                  </div>
                </div>
                <input
                  id="prod-barcode"
                  data-barcode-input="true"
                  type="text"
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  onKeyDown={handleProductBarcodeKeyDown}
                  placeholder="Scan, type, or generate"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="prod-image" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Product Image (PNG, JPEG, or WebP; max 2 MB)
                </label>
                <div className="mt-1 flex items-center gap-3">
                  <input
                    id="prod-image"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleProductImageChange(e)}
                    className="min-w-0 flex-1 text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 dark:text-slate-400 dark:file:bg-slate-800 dark:file:text-slate-200"
                  />
                  {imageDataUrl && (
                    <>
                      <img src={imageDataUrl} alt="Product preview" className="h-12 w-12 rounded-md border border-slate-200 object-cover dark:border-slate-700" />
                      <button
                        type="button"
                        onClick={() => setImageDataUrl('')}
                        className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="prod-category" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Category
                </label>
                <select
                  id="prod-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Uncategorized</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="prod-supplier" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Primary Supplier
                </label>
                <select
                  id="prod-supplier"
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">None selected</option>
                  {suppliers.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="prod-unit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Unit of Measure
                </label>
                <input
                  id="prod-unit"
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="pcs, box, kg, bottle"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="prod-reorder" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Reorder Alert Level
                </label>
                <input
                  id="prod-reorder"
                  type="number"
                  min={0}
                  step={1}
                  value={reorderLevel}
                  onChange={(e) => setReorderLevel(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="prod-cost" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Unit Cost ({currencyCode})
                </label>
                <input
                  id="prod-cost"
                  type="text"
                  inputMode="decimal"
                  value={costDecimal}
                  onChange={(e) => setCostDecimal(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="prod-sell" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Retail Selling Price ({currencyCode}) *
                </label>
                <input
                  id="prod-sell"
                  type="text"
                  inputMode="decimal"
                  required
                  value={sellingDecimal}
                  onChange={(e) => setSellingDecimal(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="prod-wholesale" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Wholesale Price ({currencyCode})
                </label>
                <input
                  id="prod-wholesale"
                  type="text"
                  inputMode="decimal"
                  value={wholesaleDecimal}
                  onChange={(e) => setWholesaleDecimal(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="prod-tax-category" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tax Category
                </label>
                <select
                  id="prod-tax-category"
                  value={taxCategory}
                  onChange={(e) => {
                    const category = e.target.value as typeof taxCategory;
                    setTaxCategory(category);
                    if (category === 'standard') setTaxPercent('16');
                    if (category === 'zero_rated' || category === 'exempt') setTaxPercent('0');
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="standard">Standard VAT (16%)</option>
                  <option value="zero_rated">Zero-Rated</option>
                  <option value="exempt">Exempt</option>
                  <option value="custom">Custom Rate</option>
                </select>
              </div>
              <div>
                <label htmlFor="prod-tax" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {taxCategory === 'standard' ? 'VAT Rate (%)' : 'Tax Rate (%)'}
                </label>
                <input
                  id="prod-tax"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={taxPercent}
                  disabled={taxCategory !== 'custom'}
                  onChange={(e) => setTaxPercent(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="text-slate-600 dark:text-slate-400">
                Unit Gross Profit:{' '}
                <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {formatMinorUnits(marginPreview.profitMinor, currencyCode)}
                </span>
                <span aria-hidden="true" className="mx-2">·</span>
                Margin:{' '}
                <span className="font-mono font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {marginPreview.marginPercent === null ? '—' : `${marginPreview.marginPercent}%`}
                </span>
              </div>
              <div className="flex-1 sm:max-w-sm">
                <label htmlFor="prod-description" className="sr-only">
                  Product description
                </label>
                <input
                  id="prod-description"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional product notes or shelf location..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                />
              </div>
            </div>

            {!editingProduct && canManageStock && (
              <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Opening Stock &amp; Batch Setup (Optional)
                  </h4>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={trackBatches}
                      onChange={(e) => setTrackBatches(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    <span>Track batch &amp; expiry dates</span>
                  </label>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label htmlFor="prod-open-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Branch
                    </label>
                    <select
                      id="prod-open-branch"
                      value={openingBranchId}
                      onChange={(e) => setOpeningBranchId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="prod-open-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Opening Quantity
                    </label>
                    <input
                      id="prod-open-qty"
                      type="number"
                      min={0}
                      step={1}
                      value={openingQuantity}
                      onChange={(e) => setOpeningQuantity(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label htmlFor="prod-batch-no" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Batch Number
                    </label>
                    <input
                      id="prod-batch-no"
                      type="text"
                      value={batchNumber}
                      onChange={(e) => setBatchNumber(e.target.value)}
                      placeholder="Batch or lot number"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label htmlFor="prod-expiry" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Expiry Date
                    </label>
                    <input
                      id="prod-expiry"
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
            )}

            {!editingProduct && (
              <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Product Variations (Sizes, Packs, Flavors)
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Optional child SKUs with independent barcodes and pricing.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddVariantRow}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Variation</span>
                  </button>
                </div>

                {variants.length > 0 && (
                  <div className="mt-3 space-y-2.5">
                    {variants.map((variant, idx) => (
                      <div
                        key={variant.key}
                        className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-6 dark:border-slate-800 dark:bg-slate-950"
                      >
                        <input
                          type="text"
                          required
                          aria-label={`Variation ${idx + 1} name`}
                          placeholder="Variant name"
                          value={variant.variantName}
                          onChange={(e) =>
                            setVariants((prev) =>
                              prev.map((row) =>
                                row.key === variant.key ? { ...row, variantName: e.target.value } : row
                              )
                            )
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                        <input
                          type="text"
                          required
                          aria-label={`Variation ${idx + 1} SKU`}
                          placeholder="Variant SKU"
                          value={variant.sku}
                          onChange={(e) =>
                            setVariants((prev) =>
                              prev.map((row) =>
                                row.key === variant.key ? { ...row, sku: e.target.value } : row
                              )
                            )
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                        <input
                          type="text"
                          aria-label={`Variation ${idx + 1} barcode`}
                          placeholder="Barcode"
                          value={variant.barcode}
                          onChange={(e) =>
                            setVariants((prev) =>
                              prev.map((row) =>
                                row.key === variant.key ? { ...row, barcode: e.target.value } : row
                              )
                            )
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                        <input
                          type="text"
                          aria-label={`Variation ${idx + 1} cost`}
                          placeholder="Cost"
                          value={variant.costDecimal}
                          onChange={(e) =>
                            setVariants((prev) =>
                              prev.map((row) =>
                                row.key === variant.key ? { ...row, costDecimal: e.target.value } : row
                              )
                            )
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
                        />
                        <input
                          type="text"
                          aria-label={`Variation ${idx + 1} retail price`}
                          placeholder="Retail Price"
                          value={variant.sellingDecimal}
                          onChange={(e) =>
                            setVariants((prev) =>
                              prev.map((row) =>
                                row.key === variant.key ? { ...row, sellingDecimal: e.target.value } : row
                              )
                            )
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
                        />
                        <div className="flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setVariants((prev) => prev.filter((row) => row.key !== variant.key))
                            }
                            aria-label={`Remove variation ${idx + 1}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  resetForm();
                }}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {submitting
                  ? 'Saving...'
                  : editingProduct
                  ? 'Save Product Changes'
                  : 'Create Product'}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {filteredProducts.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <PackagePlus className="h-8 w-8 text-slate-300 dark:text-slate-600" aria-hidden="true" />
            <h3 className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {products.length === 0 ? 'No products in catalog yet' : 'No matching products'}
            </h3>
            <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              {products.length === 0
                ? 'Add your first product SKU or import an existing CSV catalog to begin tracking branch stock levels.'
                : 'Adjust your search query, barcode filter, or stock status filter to inspect other items.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">SKU &amp; Barcode</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 text-right font-medium">Cost</th>
                  <th className="px-4 py-3 text-right font-medium">Retail Price</th>
                  <th className="px-4 py-3 font-medium">Branch Availability</th>
                  <th className="px-4 py-3 text-right font-medium">Total Stock</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredProducts.map((product) => {
                  const stockHealth = classifyStockHealth(product.totalStock, product.reorderLevel);
                  const margin = calculateProductMargin(product.costMinor, product.sellingPriceMinor);
                  const isHighlighted = scanHighlightId === product.id;

                  return (
                    <tr
                      key={product.id}
                      className={`transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        isHighlighted ? 'bg-emerald-50/70 dark:bg-emerald-950/30' : ''
                      }`}
                    >
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-2">
                          {product.imageDataUrl && (
                            <img
                              src={product.imageDataUrl}
                              alt=""
                              className="h-8 w-8 rounded border border-slate-200 object-cover dark:border-slate-700"
                            />
                          )}
                          <div>
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {product.name}
                            </div>
                            {product.brand && (
                              <div className="text-slate-500 dark:text-slate-400">{product.brand}</div>
                            )}
                          </div>
                        </div>
                        <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                          <span>Unit: {product.unit}</span>
                          {product.variants.length > 0 && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span>{product.variants.length} variations</span>
                            </>
                          )}
                          {product.supplierName && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span>{product.supplierName}</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top font-mono">
                        <div className="text-slate-900 dark:text-slate-100">{product.sku}</div>
                        <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                          {product.barcode || 'No primary barcode'}
                          {(product.additionalBarcodes?.length ?? 0) > 0 && (
                            <span className="ml-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                              +{product.additionalBarcodes!.length} extra
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top text-slate-700 dark:text-slate-300">
                        {product.categoryName}
                      </td>

                      <td className="px-4 py-3 text-right align-top font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatMinorUnits(product.costMinor, currencyCode)}
                      </td>

                      <td className="px-4 py-3 text-right align-top">
                        <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatMinorUnits(product.sellingPriceMinor, currencyCode)}
                        </div>
                        <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                          {margin.marginPercent === null ? '—' : `${margin.marginPercent}% margin`}
                          {product.wholesalePriceMinor > 0 && (
                            <span>
                              {' · '}W: {formatMinorUnits(product.wholesalePriceMinor, currencyCode)}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top text-slate-600 dark:text-slate-400">
                        {product.branchStocks.length === 0 ? (
                          <span>No branch stock yet</span>
                        ) : (
                          <div className="space-y-0.5">
                            {product.branchStocks.map((bs, i) => (
                              <div key={`${bs.branchId}-${bs.variantId ?? 'base'}-${i}`}>
                                <span>{bs.branchName}:</span>{' '}
                                <span className="font-mono font-medium text-slate-800 tabular-nums dark:text-slate-200">
                                  {bs.quantity}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right align-top">
                        <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {product.totalStock}
                        </div>
                        <div
                          className={`mt-0.5 font-medium ${
                            stockHealth === 'out_of_stock'
                              ? 'text-red-600 dark:text-red-400'
                              : stockHealth === 'low_stock'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {stockHealth === 'out_of_stock'
                            ? 'Out of Stock'
                            : stockHealth === 'low_stock'
                            ? `Low (≤${product.reorderLevel})`
                            : 'In Stock'}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right align-top">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setLabelModalProducts([product])}
                            aria-label={`Print barcode label for ${product.name}`}
                            title="Print Barcode Label"
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <Tags className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setBarcodeModalProductId(product.id)}
                            aria-label={`Manage barcodes for ${product.name}`}
                            title="Manage Barcodes & Formats"
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <Barcode className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          {canEditCatalog && (
                            <button
                              type="button"
                              onClick={() => openEditForm(product)}
                              aria-label={`Edit ${product.name}`}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                          {canDeleteCatalog && (
                            <button
                              type="button"
                              onClick={() => setArchiveTarget(product)}
                              aria-label={`Archive ${product.name}`}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CameraBarcodeModal
        open={cameraModalOpen}
        preferredDeviceId={effectiveScanner.preferredCameraDeviceId}
        continuous={false}
        duplicateCooldownMs={effectiveScanner.duplicateCooldownMs}
        title="Scan Product Barcode"
        onDetected={handleProductCameraScan}
        onClose={() => setCameraModalOpen(false)}
      />

      <ProductBarcodesModal
        open={Boolean(barcodeModalProduct)}
        businessId={businessId}
        product={barcodeModalProduct}
        allProducts={products}
        canEditCatalog={canEditCatalog}
        onUpdated={() => onDataChanged()}
        onClose={() => setBarcodeModalProductId(null)}
      />

      <BarcodeLabelModal
        open={Boolean(labelModalProducts)}
        products={labelModalProducts ?? []}
        currencyCode={currencyCode}
        onClose={() => setLabelModalProducts(null)}
      />

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Archive Product SKU?"
        description={
          archiveTarget
            ? `Archiving "${archiveTarget.name}" (${archiveTarget.sku}) removes it from active sales and catalog lists while preserving historical stock movements.`
            : ''
        }
        confirmLabel="Archive Product"
        destructive
        onConfirm={() => void handleConfirmArchive()}
        onCancel={() => setArchiveTarget(null)}
      />
    </div>
  );
};
