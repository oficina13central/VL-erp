import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Package,
  Tag,
  Plus,
  Search,
  Edit3,
  Trash2,
  Save,
  X,
  Layers,
  FileText,
  Download,
  Upload,
  History as HistoryIcon,
  Calendar,
  ArrowLeft,
  TrendingUp,
  Clock as ClockIcon,
  Zap as ZapIcon,
  Copy,
  RefreshCw,
  AlertTriangle,
  Power,
  Settings2,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import {
  Product,
  PriceList,
  PriceHistory,
  PriceUpdateJob,
  BrandItem,
  CategoryItem,
  ProductUnit
} from '../types';
import { supabase } from '../supabase';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { motion, AnimatePresence } from 'motion/react';

interface Props {
  products: Product[];
  priceLists: PriceList[];
  onRefresh: () => void;
  currentUser?: { name: string; email?: string };
}

const DEFAULT_BRANDS = ['La Fornarina', 'Villecco'];
const DEFAULT_CATEGORIES = [
  'ESPECIALIDADES',
  'PANES SALUDABLES',
  'GALLETERIA',
  'MIGA FRACCIONADO',
  'PREPIZZAS',
  'MOLDES',
  'PAN DULCE',
  'PAN RALLADO',
  'PARRILLEROS',
  'TOSTADAS',
  'PANADERIA'
];

const PAGE_SIZE = 30;

const roundPriceStep = (value: number, step: number): number => {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!step || step <= 0) return Math.round(value * 100) / 100;
  return Math.round(value / step) * step;
};

const PriceInput: React.FC<{
  initialValue: number;
  costPrice?: number;
  onSave: (value: number) => void;
}> = ({ initialValue, costPrice = 0, onSave }) => {
  const [value, setValue] = useState(initialValue.toString());

  useEffect(() => {
    setValue(initialValue.toString());
  }, [initialValue]);

  const numeric = parseFloat(value) || 0;
  const isZero = numeric <= 0;
  const isBelowCost = costPrice > 0 && numeric > 0 && numeric < costPrice;
  const marginPct = costPrice > 0 && numeric > 0
    ? ((numeric - costPrice) / costPrice) * 100
    : null;

  return (
    <div className="space-y-0.5">
      <div
        className={`flex items-center gap-0.5 px-1.5 rounded border transition-all ${
          isZero
            ? 'bg-red-50/70 border-red-200 hover:border-red-300'
            : isBelowCost
            ? 'bg-amber-50/80 border-amber-300 hover:border-amber-400'
            : 'bg-slate-50 border-slate-100 hover:bg-white hover:border-blue-200'
        }`}
      >
        <span className={`text-[8px] font-black ${isZero ? 'text-red-400' : 'text-slate-300'}`}>$</span>
        <input
          type="number"
          className={`w-full bg-transparent font-bold outline-none text-[10px] text-right py-0.5 ${
            isZero ? 'text-red-600' : isBelowCost ? 'text-amber-700' : 'text-slate-700'
          }`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onWheel={(e) => e.currentTarget.blur()}
          onBlur={() => {
            const numValue = parseFloat(value) || 0;
            if (numValue !== initialValue) {
              onSave(numValue);
            }
          }}
        />
      </div>
      {marginPct !== null && (
        <p
          className={`text-[8px] font-black text-right leading-none ${
            marginPct < 0 ? 'text-amber-600' : marginPct < 15 ? 'text-slate-400' : 'text-emerald-600'
          }`}
          title="Margen sobre costo"
        >
          {marginPct >= 0 ? '+' : ''}{marginPct.toFixed(0)}%
        </p>
      )}
    </div>
  );
};

interface ImportPreviewRow {
  productId: string;
  sku: string;
  name: string;
  costPrice?: number;
  prices: { listId: string; listName: string; oldPrice: number; newPrice: number; warning?: string }[];
}

const ProductManagement: React.FC<Props> = ({ products, priceLists, onRefresh, currentUser }) => {
  const actorName = currentUser?.name || currentUser?.email || 'SISTEMA';

  const [activeTab, setActiveTab] = useState<'PRODUCTS' | 'PRICE_LISTS' | 'ARCHIVED'>('PRODUCTS');
  const [archivedLists, setArchivedLists] = useState<any[]>([]);
  const [viewingArchivedList, setViewingArchivedList] = useState<any | null>(null);

  // Maestros dinámicos
  const [brands, setBrands] = useState<BrandItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [showMastersModal, setShowMastersModal] = useState(false);
  const [newBrandName, setNewBrandName] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');

  // Filtros y paginación
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBrand, setSelectedBrand] = useState<string>('TODAS');
  const [selectedCategory, setSelectedCategory] = useState<string>('TODAS');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const [loading, setLoading] = useState(false);
  const [viewingHistory, setViewingHistory] = useState<string | null>(null);
  const [priceHistory, setPriceHistory] = useState<PriceHistory[]>([]);

  // Actualización masiva
  const [showMassiveUpdate, setShowMassiveUpdate] = useState(false);
  const [massiveUpdateConfig, setMassiveUpdateConfig] = useState({
    listId: 'ALL',
    category: 'ALL',
    brand: 'ALL',
    operation: 'PERCENTAGE' as 'PERCENTAGE' | 'FIXED',
    value: 0,
    roundStep: 10,
    scheduledFor: format(new Date(), "yyyy-MM-dd'T'HH:mm")
  });
  const [scheduledJobs, setScheduledJobs] = useState<PriceUpdateJob[]>([]);

  // ABM Producto
  const [isEditing, setIsEditing] = useState<string | null>(null);
  const [editProduct, setEditProduct] = useState<Partial<Product>>({});
  const [showNewForm, setShowNewForm] = useState(false);
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<Product | null>(null);

  // ABM Lista de Precios / Clonado
  const [editPriceList, setEditPriceList] = useState<Partial<PriceList>>({});
  const [showPriceListForm, setShowPriceListForm] = useState(false);
  const [isEditingPriceList, setIsEditingPriceList] = useState<string | null>(null);
  const [cloneSourceList, setCloneSourceList] = useState<PriceList | null>(null);
  const [cloneConfig, setCloneConfig] = useState({
    name: '',
    description: '',
    isDerived: false,
    markupPercentage: 0,
    roundingStep: 10
  });

  // Archivo histórico
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [selectedListToArchive, setSelectedListToArchive] = useState<string>('');
  const [archivedSearchTerm, setArchivedSearchTerm] = useState('');

  // Importación Excel/CSV
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreviewRow[] | null>(null);

  const activePriceLists = useMemo(
    () => priceLists.filter((l) => l.isActive !== false),
    [priceLists]
  );

  const availableBrands = useMemo(() => {
    if (brands.length > 0) return brands.filter((b) => b.isActive).map((b) => b.name);
    const fromProducts = Array.from(new Set(products.map((p) => p.brand).filter(Boolean)));
    return Array.from(new Set([...DEFAULT_BRANDS, ...fromProducts]));
  }, [brands, products]);

  const availableCategories = useMemo(() => {
    if (categories.length > 0) return categories.filter((c) => c.isActive).map((c) => c.name);
    const fromProducts = Array.from(new Set(products.map((p) => p.category).filter(Boolean)));
    return Array.from(new Set([...DEFAULT_CATEGORIES, ...fromProducts]));
  }, [categories, products]);

  useEffect(() => {
    fetchMasters();
    fetchScheduledJobs();
    processPendingJobs();
  }, []);

  useEffect(() => {
    if (activeTab === 'ARCHIVED') {
      fetchArchivedLists();
    }
  }, [activeTab]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedBrand, selectedCategory, statusFilter, onlyAlerts]);

  const fetchMasters = async () => {
    try {
      const [brandsRes, catsRes] = await Promise.all([
        supabase.from('brands').select('*').order('sort_order', { ascending: true }),
        supabase.from('categories').select('*').order('sort_order', { ascending: true })
      ]);
      if (brandsRes.data) {
        setBrands(
          brandsRes.data.map((b) => ({
            id: b.id,
            name: b.name,
            isActive: b.is_active ?? true,
            sortOrder: b.sort_order ?? 0
          }))
        );
      }
      if (catsRes.data) {
        setCategories(
          catsRes.data.map((c) => ({
            id: c.id,
            name: c.name,
            isActive: c.is_active ?? true,
            sortOrder: c.sort_order ?? 0
          }))
        );
      }
    } catch {
      // Fallback silencioso si no se ejecutó migración v1.2 aún
    }
  };

  const fetchArchivedLists = async () => {
    const { data } = await supabase
      .from('archived_price_lists')
      .select('*')
      .order('created_at', { ascending: false });
    if (data) setArchivedLists(data);
  };

  const fetchScheduledJobs = async () => {
    try {
      const { data, error } = await supabase
        .from('price_update_jobs')
        .select('*')
        .order('scheduled_for', { ascending: true });
      if (error) return;

      setScheduledJobs(
        (data || []).map((j) => ({
          id: j.id,
          priceListId: j.price_list_id,
          category: j.category,
          brand: j.brand,
          operation: j.operation,
          value: Number(j.value),
          roundStep: j.round_step ?? 10,
          createdBy: j.created_by,
          status: j.status,
          scheduledFor: j.scheduled_for,
          createdAt: j.created_at
        }))
      );
    } catch (error) {
      console.error(error);
    }
  };

  const processPendingJobs = async () => {
    try {
      const { data: processedCount, error } = await supabase.rpc('process_due_price_jobs', {
        p_executed_by: actorName
      });
      if (error) return;
      if (processedCount && processedCount > 0) {
        alert(`Se ejecutaron ${processedCount} actualizaciones de precios programadas.`);
        fetchScheduledJobs();
        onRefresh();
      }
    } catch (error) {
      console.error('Error processing pending jobs:', error);
    }
  };

  // Filtrado de productos
  const filteredProducts = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return products.filter((p) => {
      const isActive = p.isActive !== false;
      if (statusFilter === 'ACTIVE' && !isActive) return false;
      if (statusFilter === 'INACTIVE' && isActive) return false;
      if (selectedBrand !== 'TODAS' && p.brand !== selectedBrand) return false;
      if (selectedCategory !== 'TODAS' && p.category !== selectedCategory) return false;

      if (onlyAlerts) {
        const hasZeroOrBelowCost = activePriceLists.some((l) => {
          const price = p.prices[l.id] || 0;
          return price <= 0 || ((p.costPrice || 0) > 0 && price < (p.costPrice || 0));
        });
        if (!hasZeroOrBelowCost) return false;
      }

      if (!term) return true;
      return (
        p.name.toLowerCase().includes(term) ||
        (p.sku && p.sku.toLowerCase().includes(term)) ||
        (p.barcode && p.barcode.toLowerCase().includes(term)) ||
        p.brand.toLowerCase().includes(term)
      );
    });
  }, [products, searchTerm, selectedBrand, selectedCategory, statusFilter, onlyAlerts, activePriceLists]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const paginatedProducts = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredProducts.slice(start, start + PAGE_SIZE);
  }, [filteredProducts, currentPage]);

  // Alertas de catálogo
  const catalogAlertsCount = useMemo(() => {
    return products.filter((p) => {
      if (p.isActive === false) return false;
      return activePriceLists.some((l) => (p.prices[l.id] || 0) <= 0);
    }).length;
  }, [products, activePriceLists]);

  // Vista previa en vivo para Actualización Masiva
  const massivePreview = useMemo(() => {
    const targetLists =
      massiveUpdateConfig.listId === 'ALL'
        ? activePriceLists.filter((l) => !l.baseListId)
        : activePriceLists.filter((l) => l.id === massiveUpdateConfig.listId);

    const targetProducts = products.filter((p) => {
      if (p.isActive === false) return false;
      const matchesCat =
        massiveUpdateConfig.category === 'ALL' || p.category === massiveUpdateConfig.category;
      const matchesBrand =
        massiveUpdateConfig.brand === 'ALL' || p.brand === massiveUpdateConfig.brand;
      return matchesCat && matchesBrand;
    });

    const sampleList = targetLists[0];
    const samples = sampleList
      ? targetProducts.slice(0, 4).map((p) => {
          const oldP = p.prices[sampleList.id] || 0;
          const raw =
            massiveUpdateConfig.operation === 'PERCENTAGE'
              ? oldP * (1 + massiveUpdateConfig.value / 100)
              : oldP + massiveUpdateConfig.value;
          const newP = roundPriceStep(raw, massiveUpdateConfig.roundStep);
          return { name: p.name, oldP, newP, listName: sampleList.name };
        })
      : [];

    return {
      listsCount: targetLists.length,
      productsCount: targetProducts.length,
      samples
    };
  }, [massiveUpdateConfig, activePriceLists, products]);

  const handleArchiveList = async () => {
    if (!selectedListToArchive) return;

    const listsToArchive =
      selectedListToArchive === 'ALL'
        ? activePriceLists
        : priceLists.filter((l) => l.id === selectedListToArchive);

    if (listsToArchive.length === 0) return;

    let successCount = 0;
    let errorCount = 0;

    for (const list of listsToArchive) {
      const pricesSnapshot: Record<string, number> = {};
      products.forEach((p) => {
        if (p.prices[list.id] !== undefined) {
          pricesSnapshot[p.id] = p.prices[list.id];
        }
      });

      try {
        const { error } = await supabase.from('archived_price_lists').insert([
          {
            original_list_id: list.id,
            name: `${list.name} - ${format(new Date(), 'MMMM yyyy', { locale: es }).toUpperCase()}`,
            valid_from: new Date().toISOString(),
            prices_snapshot: pricesSnapshot
          }
        ]);
        if (error) throw error;
        successCount++;
      } catch (error) {
        console.error(`Error al archivar la lista ${list.name}:`, error);
        errorCount++;
      }
    }

    if (successCount > 0) {
      alert(
        selectedListToArchive === 'ALL'
          ? `Se archivaron ${successCount} listas correctamente.${errorCount > 0 ? ` Fallaron ${errorCount}.` : ''}`
          : 'Copia de seguridad creada exitosamente.'
      );
      setShowArchiveModal(false);
      setSelectedListToArchive('');
      fetchArchivedLists();
    } else {
      alert('No se pudo crear ninguna copia de seguridad.');
    }
  };

  const translateMonthNames = (name: string) =>
    name
      .replace(/JANUARY/g, 'ENERO')
      .replace(/FEBRUARY/g, 'FEBRERO')
      .replace(/MARCH/g, 'MARZO')
      .replace(/APRIL/g, 'ABRIL')
      .replace(/MAY/g, 'MAYO')
      .replace(/JUNE/g, 'JUNIO')
      .replace(/JULY/g, 'JULIO')
      .replace(/AUGUST/g, 'AGOSTO')
      .replace(/SEPTEMBER/g, 'SEPTIEMBRE')
      .replace(/OCTOBER/g, 'OCTUBRE')
      .replace(/NOVEMBER/g, 'NOVIEMBRE')
      .replace(/DECEMBER/g, 'DICIEMBRE');

  const exportArchivedListToPDF = (archivedList: any) => {
    const doc = new jsPDF();
    const today = format(new Date(archivedList.created_at), 'dd/MM/yyyy');

    doc.setFontSize(16);
    doc.setTextColor(40, 40, 40);
    const title = `LISTA HISTÓRICA: ${translateMonthNames(archivedList.name).toUpperCase()}`;
    const splitTitle = doc.splitTextToSize(title, 180);
    doc.text(splitTitle, 14, 20);

    const yPos = 20 + splitTitle.length * 7;
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100);
    doc.text(`Fecha de Archivo: ${today}`, 14, yPos);
    doc.text(`ID Referencia: ${archivedList.id.split('-')[0]}`, 14, yPos + 5);

    const tableData = products
      .filter((p) => archivedList.prices_snapshot[p.id] !== undefined)
      .map((p) => [
        p.sku || p.id,
        p.name.toUpperCase(),
        p.brand.toUpperCase(),
        p.category.toUpperCase(),
        `$${archivedList.prices_snapshot[p.id].toLocaleString('es-AR')}`
      ]);

    autoTable(doc, {
      head: [['SKU', 'Producto', 'Marca', 'Categoría', 'Precio Histórico']],
      body: tableData,
      startY: yPos + 12,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [41, 128, 185], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [245, 245, 245] },
      columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } }
    });

    doc.save(`lista_historica_${archivedList.name.replace(/\s+/g, '_').toLowerCase()}_${today}.pdf`);
  };

  const fetchPriceHistory = async (listId: string) => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('price_history')
        .select('*')
        .eq('price_list_id', listId)
        .order('effective_date', { ascending: false })
        .limit(150);

      if (error) throw error;

      setPriceHistory(
        (data || []).map((item) => ({
          id: item.id,
          priceListId: item.price_list_id,
          productId: item.product_id,
          price: Number(item.price),
          oldPrice: item.old_price !== null && item.old_price !== undefined ? Number(item.old_price) : Number(item.price),
          newPrice: item.new_price !== null && item.new_price !== undefined ? Number(item.new_price) : undefined,
          changedBy: item.changed_by || undefined,
          reason: item.reason || 'MANUAL',
          effectiveDate: item.effective_date
        }))
      );
      setViewingHistory(listId);
    } catch (error) {
      console.error(error);
      alert('Error al cargar el historial');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveProduct = async () => {
    const name = editProduct.name?.trim();
    if (!name) {
      alert('El nombre del producto es obligatorio');
      return;
    }

    setLoading(true);
    try {
      const productData = {
        sku: editProduct.sku?.trim() || null,
        barcode: editProduct.barcode?.trim() || null,
        name,
        brand: editProduct.brand || availableBrands[0] || 'La Fornarina',
        category: editProduct.category || availableCategories[0] || 'ESPECIALIDADES',
        unit: editProduct.unit || 'UN',
        units_per_pack: Math.max(1, Number(editProduct.unitsPerPack) || 1),
        cost_price: Math.max(0, Number(editProduct.costPrice) || 0),
        tax_rate: Number(editProduct.taxRate ?? 21),
        is_active: editProduct.isActive ?? true,
        bonus_enabled: editProduct.bonusEnabled ?? true,
        bonus_threshold: editProduct.bonusThreshold ?? 20,
        bonus_percentage: editProduct.bonusPercentage ?? 10
      };

      if (isEditing) {
        const { error } = await supabase.from('products').update(productData).eq('id', isEditing);
        if (error) throw error;
      } else {
        const newId = 'p-' + Math.random().toString(36).substr(2, 6);
        const { data, error } = await supabase
          .from('products')
          .insert([{ ...productData, id: newId }])
          .select()
          .single();

        if (error) throw error;

        if (data && priceLists.length > 0) {
          const initialPrices = priceLists.map((list) => ({
            product_id: data.id,
            price_list_id: list.id,
            price: 0
          }));
          const { error: pricesError } = await supabase.from('product_prices').insert(initialPrices);
          if (pricesError) throw pricesError;
        }
      }

      onRefresh();
      setIsEditing(null);
      setShowNewForm(false);
      setEditProduct({});
    } catch (error: any) {
      console.error('Error saving product:', error);
      alert(`Error al guardar el producto: ${error.message || 'Error desconocido'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleProductActive = async (product: Product) => {
    const nextActive = product.isActive === false;
    try {
      const { error } = await supabase
        .from('products')
        .update({ is_active: nextActive })
        .eq('id', product.id);
      if (error) throw error;
      onRefresh();
    } catch (error: any) {
      alert(`No se pudo cambiar el estado: ${error.message || 'Error desconocido'}`);
    }
  };

  const handleUpdatePrice = async (
    productId: string,
    listId: string,
    newPrice: number,
    reason: string = 'MANUAL'
  ) => {
    try {
      const product = products.find((p) => p.id === productId);
      const oldPrice = product?.prices[listId] || 0;
      if (oldPrice === newPrice) return;

      await supabase.from('price_history').insert([
        {
          price_list_id: listId,
          product_id: productId,
          price: oldPrice,
          old_price: oldPrice,
          new_price: newPrice,
          changed_by: actorName,
          reason,
          effective_date: new Date().toISOString()
        }
      ]);

      const { error: upsertError } = await supabase
        .from('product_prices')
        .upsert(
          { product_id: productId, price_list_id: listId, price: newPrice },
          { onConflict: 'product_id,price_list_id' }
        );
      if (upsertError) throw upsertError;

      await supabase
        .from('price_lists')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', listId);

      // Si esta lista es base de otras listas derivadas, propagar el cambio al producto
      const hasDerived = priceLists.some((l) => l.baseListId === listId && l.isActive !== false);
      if (hasDerived) {
        await supabase.rpc('sync_derived_price_lists', {
          p_base_list_id: listId,
          p_changed_by: actorName,
          p_product_id: productId
        });
      }

      onRefresh();
    } catch (error) {
      console.error(error);
    }
  };

  const handleMassiveUpdate = async (isScheduled: boolean) => {
    setLoading(true);
    try {
      if (isScheduled) {
        const jobData = {
          id: 'job-' + Math.random().toString(36).substr(2, 6),
          price_list_id: massiveUpdateConfig.listId,
          category: massiveUpdateConfig.category === 'ALL' ? null : massiveUpdateConfig.category,
          brand: massiveUpdateConfig.brand === 'ALL' ? null : massiveUpdateConfig.brand,
          operation: massiveUpdateConfig.operation,
          value: massiveUpdateConfig.value,
          round_step: massiveUpdateConfig.roundStep,
          created_by: actorName,
          status: 'PENDING',
          scheduled_for: new Date(massiveUpdateConfig.scheduledFor).toISOString(),
          created_at: new Date().toISOString()
        };

        const { error } = await supabase.from('price_update_jobs').insert([jobData]);
        if (error) throw error;

        setShowMassiveUpdate(false);
        alert('Actualización programada con éxito.');
        fetchScheduledJobs();
      } else {
        const { data, error } = await supabase.rpc('apply_massive_price_update', {
          p_list_id: massiveUpdateConfig.listId,
          p_category: massiveUpdateConfig.category === 'ALL' ? null : massiveUpdateConfig.category,
          p_brand: massiveUpdateConfig.brand === 'ALL' ? null : massiveUpdateConfig.brand,
          p_operation: massiveUpdateConfig.operation,
          p_value: massiveUpdateConfig.value,
          p_round_step: massiveUpdateConfig.roundStep,
          p_changed_by: actorName,
          p_reason: 'MASSIVE_UPDATE'
        });

        if (error) throw error;

        setShowMassiveUpdate(false);
        const updated = data?.updated_count ?? 0;
        const derived = data?.derived_updated_count ?? 0;
        alert(
          `Actualización masiva completada (${updated} precios actualizados${
            derived > 0 ? `, ${derived} en listas derivadas` : ''
          }).`
        );
        onRefresh();
      }
    } catch (error: any) {
      console.error(error);
      alert(`Error al procesar la actualización masiva: ${error.message || 'Verifique la migración SQL v1.2'}`);
    } finally {
      setLoading(false);
    }
  };

  const cancelJob = async (id: string) => {
    try {
      await supabase.from('price_update_jobs').update({ status: 'CANCELLED' }).eq('id', id);
      fetchScheduledJobs();
    } catch (error) {
      console.error(error);
    }
  };

  const handleSavePriceList = async () => {
    const name = editPriceList.name?.trim();
    if (!name) {
      alert('El nombre de la lista es obligatorio');
      return;
    }

    setLoading(true);
    try {
      if (editPriceList.isDefault) {
        await supabase.from('price_lists').update({ is_default: false }).neq('id', isEditingPriceList || '');
      }

      const listData = {
        name,
        description: editPriceList.description || '',
        is_active: editPriceList.isActive ?? true,
        is_default: editPriceList.isDefault ?? false,
        base_list_id: editPriceList.baseListId || null,
        markup_percentage: Number(editPriceList.markupPercentage) || 0,
        rounding_step: Number(editPriceList.roundingStep ?? 10),
        updated_at: new Date().toISOString()
      };

      if (isEditingPriceList) {
        const { error } = await supabase
          .from('price_lists')
          .update(listData)
          .eq('id', isEditingPriceList);
        if (error) throw error;

        if (listData.base_list_id) {
          await supabase.rpc('sync_derived_price_lists', {
            p_base_list_id: listData.base_list_id,
            p_changed_by: actorName,
            p_product_id: null
          });
        }
      } else {
        const newListId = 'list-' + Math.random().toString(36).substr(2, 6);
        const { error } = await supabase.from('price_lists').insert([{ ...listData, id: newListId }]);
        if (error) throw error;

        if (listData.base_list_id) {
          await supabase.rpc('sync_derived_price_lists', {
            p_base_list_id: listData.base_list_id,
            p_changed_by: actorName,
            p_product_id: null
          });
        } else if (products.length > 0) {
          const initialPrices = products.map((p) => ({
            product_id: p.id,
            price_list_id: newListId,
            price: 0
          }));
          await supabase.from('product_prices').insert(initialPrices);
        }
      }

      onRefresh();
      setShowPriceListForm(false);
      setIsEditingPriceList(null);
      setEditPriceList({});
    } catch (error: any) {
      console.error(error);
      alert(`Error al guardar la lista: ${error.message || 'Error desconocido'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleClonePriceList = async () => {
    if (!cloneSourceList || !cloneConfig.name.trim()) {
      alert('Ingresa un nombre para la nueva lista.');
      return;
    }

    setLoading(true);
    try {
      const newListId = 'list-' + Math.random().toString(36).substr(2, 6);
      const { error } = await supabase.rpc('clone_price_list', {
        p_source_list_id: cloneSourceList.id,
        p_new_list_id: newListId,
        p_name: cloneConfig.name.trim(),
        p_description: cloneConfig.description.trim(),
        p_is_derived: cloneConfig.isDerived,
        p_markup_percentage: cloneConfig.markupPercentage,
        p_rounding_step: cloneConfig.roundingStep
      });
      if (error) throw error;

      setCloneSourceList(null);
      onRefresh();
      alert('Lista clonada exitosamente.');
    } catch (error: any) {
      alert(`Error al clonar lista: ${error.message || 'Error desconocido'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleSyncDerivedList = async (list: PriceList) => {
    if (!list.baseListId) return;
    setLoading(true);
    try {
      const { data: updatedCount, error } = await supabase.rpc('sync_derived_price_lists', {
        p_base_list_id: list.baseListId,
        p_changed_by: actorName,
        p_product_id: null
      });
      if (error) throw error;
      onRefresh();
      alert(`Lista sincronizada (${updatedCount || 0} precios actualizados).`);
    } catch (error: any) {
      alert(`Error al sincronizar: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Exportación / Importación Excel
  const exportCatalogToExcel = () => {
    const rows = filteredProducts.map((p) => {
      const base: Record<string, any> = {
        ID: p.id,
        SKU: p.sku || '',
        CodigoBarras: p.barcode || '',
        Producto: p.name,
        Marca: p.brand,
        Categoria: p.category,
        Unidad: p.unit || 'UN',
        UnidadesPorBulto: p.unitsPerPack || 1,
        Costo: p.costPrice || 0,
        IVA: p.taxRate ?? 21,
        Activo: p.isActive !== false ? 'SI' : 'NO'
      };
      activePriceLists.forEach((l) => {
        base[`Lista: ${l.name}`] = p.prices[l.id] || 0;
      });
      return base;
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Catalogo_Precios');
    XLSX.writeFile(workbook, `Catalogo_Precios_${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer);
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet);

      const preview: ImportPreviewRow[] = [];

      for (const row of rows) {
        const idVal = row['ID'] ? String(row['ID']).trim() : '';
        const skuVal = row['SKU'] ? String(row['SKU']).trim() : '';
        const nameVal = row['Producto'] ? String(row['Producto']).trim() : '';

        const product =
          products.find((p) => p.id === idVal) ||
          (skuVal ? products.find((p) => p.sku === skuVal) : undefined) ||
          (nameVal ? products.find((p) => p.name.toLowerCase() === nameVal.toLowerCase()) : undefined);

        if (!product) continue;

        const nextCost =
          row['Costo'] !== undefined && row['Costo'] !== ''
            ? Number(row['Costo'])
            : undefined;

        const priceChanges: ImportPreviewRow['prices'] = [];
        activePriceLists.forEach((list) => {
          const colKey = `Lista: ${list.name}`;
          if (row[colKey] !== undefined && row[colKey] !== '') {
            const newPrice = Math.max(0, Number(row[colKey]) || 0);
            const oldPrice = product.prices[list.id] || 0;
            if (newPrice !== oldPrice) {
              let warning: string | undefined;
              if (newPrice === 0) warning = 'Precio en $0';
              else if (oldPrice > 0 && Math.abs(newPrice - oldPrice) / oldPrice > 0.5) {
                warning = 'Variación > 50%';
              }
              priceChanges.push({
                listId: list.id,
                listName: list.name,
                oldPrice,
                newPrice,
                warning
              });
            }
          }
        });

        const costChanged =
          nextCost !== undefined && !Number.isNaN(nextCost) && nextCost !== (product.costPrice || 0);

        if (priceChanges.length > 0 || costChanged) {
          preview.push({
            productId: product.id,
            sku: product.sku || product.id,
            name: product.name,
            costPrice: costChanged ? nextCost : undefined,
            prices: priceChanges
          });
        }
      }

      if (preview.length === 0) {
        alert('No se detectaron cambios válidos para importar. Usa la plantilla exportada desde "Exportar Excel".');
        return;
      }

      setImportPreview(preview);
    } catch (error) {
      console.error(error);
      alert('No se pudo leer el archivo Excel/CSV.');
    }
  };

  const confirmImportChanges = async () => {
    if (!importPreview) return;
    setLoading(true);
    try {
      for (const item of importPreview) {
        if (item.costPrice !== undefined) {
          await supabase
            .from('products')
            .update({ cost_price: item.costPrice })
            .eq('id', item.productId);
        }
        for (const pChange of item.prices) {
          await handleUpdatePrice(item.productId, pChange.listId, pChange.newPrice, 'IMPORT');
        }
      }
      setImportPreview(null);
      onRefresh();
      alert(`Importación aplicada a ${importPreview.length} productos.`);
    } catch (error) {
      console.error(error);
      alert('Ocurrió un error al aplicar la importación.');
    } finally {
      setLoading(false);
    }
  };

  const exportToPDF = (list: PriceList) => {
    const doc = new jsPDF();
    doc.setFontSize(20);
    doc.setTextColor(15, 23, 42);
    doc.text('VL ERP', 14, 22);

    doc.setFontSize(12);
    doc.setTextColor(100, 116, 139);
    doc.text(`Lista de Precios: ${list.name.toUpperCase()}`, 14, 32);
    doc.text(`Vigente desde: ${format(new Date(list.updatedAt || new Date()), 'dd/MM/yyyy HH:mm')}`, 14, 40);

    const tableData = products
      .filter((p) => p.isActive !== false && (p.prices[list.id] || 0) > 0)
      .map((p) => [
        p.sku || p.id,
        p.name,
        p.brand,
        p.category,
        `${p.unit || 'UN'}${p.unitsPerPack && p.unitsPerPack > 1 ? ` x${p.unitsPerPack}` : ''}`,
        `$${p.prices[list.id]?.toLocaleString('es-AR') || '0'}`
      ]);

    autoTable(doc, {
      startY: 50,
      head: [['SKU', 'Producto', 'Marca', 'Categoría', 'Pres.', 'Precio']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { top: 50 },
      columnStyles: { 5: { halign: 'right', fontStyle: 'bold' } }
    });

    doc.save(`Lista_Precios_${list.name.replace(/\s+/g, '_')}_${format(new Date(), 'yyyyMMdd')}.pdf`);
  };

  // Maestros: agregar marca o categoría
  const handleAddBrand = async () => {
    const name = newBrandName.trim();
    if (!name) return;
    const { error } = await supabase.from('brands').insert([
      { id: 'b-' + Math.random().toString(36).substr(2, 6), name, is_active: true, sort_order: brands.length + 1 }
    ]);
    if (error) {
      alert(`Error al agregar marca: ${error.message}`);
      return;
    }
    setNewBrandName('');
    fetchMasters();
  };

  const handleToggleBrand = async (b: BrandItem) => {
    await supabase.from('brands').update({ is_active: !b.isActive }).eq('id', b.id);
    fetchMasters();
  };

  const handleAddCategory = async () => {
    const name = newCategoryName.trim().toUpperCase();
    if (!name) return;
    const { error } = await supabase.from('categories').insert([
      { id: 'cat-' + Math.random().toString(36).substr(2, 6), name, is_active: true, sort_order: categories.length + 1 }
    ]);
    if (error) {
      alert(`Error al agregar categoría: ${error.message}`);
      return;
    }
    setNewCategoryName('');
    fetchMasters();
  };

  const handleToggleCategory = async (c: CategoryItem) => {
    await supabase.from('categories').update({ is_active: !c.isActive }).eq('id', c.id);
    fetchMasters();
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight uppercase">Catálogo y Precios</h1>
          <p className="text-slate-500 font-medium">Administra SKUs, costos, márgenes y múltiples listas de precios.</p>

          <div className="flex flex-wrap items-center gap-6 mt-4">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-blue-500"></div>
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                Activos: <span className="text-slate-900">{products.filter((p) => p.isActive !== false).length}</span> / {products.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                Listas Activas: <span className="text-slate-900">{activePriceLists.length}</span>
              </span>
            </div>
            {catalogAlertsCount > 0 && (
              <button
                onClick={() => {
                  setActiveTab('PRODUCTS');
                  setOnlyAlerts((prev) => !prev);
                }}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest transition-all ${
                  onlyAlerts ? 'bg-red-600 text-white' : 'bg-red-50 text-red-600 hover:bg-red-100'
                }`}
              >
                <AlertTriangle size={12} /> {catalogAlertsCount} productos con precio $0
              </button>
            )}
          </div>
        </div>

        <div className="flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm">
          <button
            onClick={() => setActiveTab('PRODUCTS')}
            className={`px-6 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
              activeTab === 'PRODUCTS' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-500 hover:bg-slate-50'
            }`}
          >
            Productos
          </button>
          <button
            onClick={() => setActiveTab('PRICE_LISTS')}
            className={`px-6 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
              activeTab === 'PRICE_LISTS' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-500 hover:bg-slate-50'
            }`}
          >
            Listas de Precios
          </button>
          <button
            onClick={() => setActiveTab('ARCHIVED')}
            className={`px-6 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
              activeTab === 'ARCHIVED' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-500 hover:bg-slate-50'
            }`}
          >
            Archivo Histórico
          </button>
        </div>
      </header>

      {activeTab === 'PRODUCTS' && (
        <div className="space-y-6">
          <div className="bg-white rounded-[2.5rem] border border-slate-200 shadow-xl overflow-hidden">
            <div className="p-6 border-b border-slate-100 bg-slate-50/50 space-y-4">
              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                <div className="relative flex-1">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <input
                    type="text"
                    placeholder="Buscar por nombre, SKU, código de barras o marca..."
                    className="w-full pl-12 pr-4 py-3 bg-white border border-slate-200 rounded-2xl outline-none focus:ring-4 focus:ring-blue-500/10 font-bold text-slate-700 transition-all"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={exportCatalogToExcel}
                    className="px-4 py-3 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-2xl font-black uppercase tracking-widest text-[10px] flex items-center gap-2 hover:bg-emerald-100 transition-all"
                    title="Exportar catálogo y listas a Excel"
                  >
                    <FileSpreadsheet size={15} /> Exportar
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-3 bg-white text-slate-700 border border-slate-200 rounded-2xl font-black uppercase tracking-widest text-[10px] flex items-center gap-2 hover:bg-slate-50 transition-all"
                    title="Importar precios desde Excel/CSV"
                  >
                    <Upload size={15} /> Importar
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={handleImportFile}
                  />
                  <button
                    onClick={() => setShowMastersModal(true)}
                    className="px-4 py-3 bg-white text-slate-600 border border-slate-200 rounded-2xl font-black uppercase tracking-widest text-[10px] flex items-center gap-2 hover:bg-slate-50 transition-all"
                  >
                    <Settings2 size={15} /> Marcas / Cat.
                  </button>
                  <button
                    onClick={() => setShowMassiveUpdate(true)}
                    className="px-5 py-3 bg-amber-600 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] flex items-center gap-2 hover:bg-amber-700 transition-all shadow-lg"
                  >
                    <TrendingUp size={15} /> Actualización Masiva
                  </button>
                  <button
                    onClick={() => {
                      setIsEditing(null);
                      setEditProduct({
                        brand: availableBrands[0] || 'La Fornarina',
                        category: availableCategories[0] || 'ESPECIALIDADES',
                        unit: 'UN',
                        unitsPerPack: 1,
                        costPrice: 0,
                        taxRate: 21,
                        isActive: true,
                        bonusEnabled: true,
                        bonusThreshold: 20,
                        bonusPercentage: 10
                      });
                      setShowNewForm(true);
                    }}
                    className="px-5 py-3 bg-slate-900 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] flex items-center gap-2 hover:bg-blue-600 transition-all shadow-lg"
                  >
                    <Plus size={15} /> Nuevo Producto
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-[10px] font-black uppercase tracking-widest text-slate-600 outline-none"
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                >
                  <option value="TODAS">Marca: Todas</option>
                  {availableBrands.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>

                <select
                  className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-[10px] font-black uppercase tracking-widest text-slate-600 outline-none"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                >
                  <option value="TODAS">Categoría: Todas</option>
                  {availableCategories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                  {([
                    { id: 'ACTIVE', label: 'Activos' },
                    { id: 'INACTIVE', label: 'Inactivos' },
                    { id: 'ALL', label: 'Todos' }
                  ] as const).map((st) => (
                    <button
                      key={st.id}
                      onClick={() => setStatusFilter(st.id)}
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${
                        statusFilter === st.id ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-2 px-3 py-2 bg-white border border-slate-200 rounded-xl cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyAlerts}
                    onChange={(e) => setOnlyAlerts(e.target.checked)}
                    className="rounded text-red-600"
                  />
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-600">
                    Solo alertas ($0 o bajo costo)
                  </span>
                </label>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[1000px] table-fixed">
                <thead className="bg-slate-100 border-b border-slate-200">
                  <tr className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                    <th className="px-4 py-3 sticky left-0 bg-slate-100 z-20 border-r border-slate-200 w-[280px]">
                      Producto / SKU / Costo
                    </th>
                    {activePriceLists.map((list) => (
                      <th key={list.id} className="px-3 py-3 text-center border-l border-slate-200 bg-slate-50/50">
                        <div className="flex flex-col items-center">
                          <span className="truncate w-full">{list.name}</span>
                          <span className="text-[7px] text-slate-400 font-bold mt-0.5">
                            {list.baseListId
                              ? `Derivada (${list.markupPercentage && list.markupPercentage >= 0 ? '+' : ''}${list.markupPercentage || 0}%)`
                              : list.isDefault
                              ? 'Por Defecto'
                              : `Ref: ${list.id.substr(0, 6)}`}
                          </span>
                        </div>
                      </th>
                    ))}
                    <th className="px-4 py-3 text-right border-l border-slate-200 w-[110px]">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {paginatedProducts.map((product) => {
                    const isInactive = product.isActive === false;
                    return (
                      <tr
                        key={product.id}
                        className={`transition-all group ${
                          isInactive ? 'bg-slate-50/70 opacity-60' : 'hover:bg-blue-50/30'
                        }`}
                      >
                        <td className="px-4 py-2 sticky left-0 bg-white group-hover:bg-blue-50/30 z-10 border-r border-slate-200">
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 bg-slate-50 rounded-lg flex items-center justify-center text-slate-400 shrink-0">
                              <Package size={13} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="font-bold text-slate-800 uppercase text-[10px] truncate">
                                  {product.name}
                                </p>
                                {isInactive && (
                                  <span className="px-1.5 py-0.5 bg-slate-200 text-slate-600 rounded text-[7px] font-black uppercase">
                                    Inactivo
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-[8px] font-black uppercase tracking-wider truncate">
                                <span className="text-blue-500">{product.brand}</span>
                                <span className="text-slate-300">•</span>
                                <span className="text-slate-400">{product.sku || product.id}</span>
                                {(product.costPrice || 0) > 0 && (
                                  <>
                                    <span className="text-slate-300">•</span>
                                    <span className="text-slate-500">Costo ${product.costPrice?.toLocaleString('es-AR')}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        {activePriceLists.map((list) => (
                          <td key={list.id} className="px-3 py-2 border-l border-slate-100">
                            <PriceInput
                              initialValue={product.prices[list.id] || 0}
                              costPrice={product.costPrice}
                              onSave={(newPrice) => handleUpdatePrice(product.id, list.id, newPrice)}
                            />
                          </td>
                        ))}
                        <td className="px-3 py-2 text-right border-l border-slate-100">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => handleToggleProductActive(product)}
                              className={`p-1.5 rounded-lg transition-all ${
                                isInactive
                                  ? 'text-emerald-600 hover:bg-emerald-50'
                                  : 'text-slate-300 hover:text-amber-600 hover:bg-amber-50'
                              }`}
                              title={isInactive ? 'Reactivar Producto' : 'Desactivar Producto'}
                            >
                              <Power size={14} />
                            </button>
                            <button
                              onClick={() => {
                                setIsEditing(product.id);
                                setEditProduct(product);
                                setShowNewForm(true);
                              }}
                              className="p-1.5 text-slate-300 hover:text-blue-600 hover:bg-white rounded-lg transition-all"
                              title="Editar Producto"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              onClick={() => setConfirmDeleteProduct(product)}
                              className="p-1.5 text-slate-300 hover:text-red-600 hover:bg-white rounded-lg transition-all"
                              title="Eliminar Producto"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {paginatedProducts.length === 0 && (
                    <tr>
                      <td colSpan={activePriceLists.length + 2} className="px-6 py-20 text-center">
                        <div className="bg-slate-50 w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4 text-slate-200">
                          <Package size={32} />
                        </div>
                        <p className="text-slate-300 font-black uppercase tracking-widest text-xs">
                          No se encontraron productos
                        </p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                  Mostrando {(currentPage - 1) * PAGE_SIZE + 1} -{' '}
                  {Math.min(currentPage * PAGE_SIZE, filteredProducts.length)} de {filteredProducts.length} productos
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="p-2 bg-white border border-slate-200 rounded-xl disabled:opacity-40 hover:bg-slate-100"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <span className="text-xs font-black text-slate-700 px-2">
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="p-2 bg-white border border-slate-200 rounded-xl disabled:opacity-40 hover:bg-slate-100"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'PRICE_LISTS' && (
        <div className="space-y-8">
          <div className="flex justify-end">
            <button
              onClick={() => {
                setIsEditingPriceList(null);
                setEditPriceList({ isActive: true, roundingStep: 10, markupPercentage: 0 });
                setShowPriceListForm(true);
              }}
              className="px-6 py-3 bg-blue-600 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] flex items-center gap-2 hover:bg-blue-700 transition-all shadow-lg"
            >
              <Plus size={16} /> Nueva Lista de Precios
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {priceLists.map((list) => {
              const baseList = list.baseListId ? priceLists.find((l) => l.id === list.baseListId) : null;
              return (
                <div
                  key={list.id}
                  className={`bg-white p-8 rounded-[2.5rem] border shadow-xl hover:shadow-2xl transition-all group relative overflow-hidden ${
                    list.isActive === false ? 'border-slate-200 opacity-60' : 'border-slate-200'
                  }`}
                >
                  <div className="absolute top-0 right-0 p-6 opacity-0 group-hover:opacity-100 transition-all flex gap-2">
                    <button
                      onClick={() => {
                        setCloneSourceList(list);
                        setCloneConfig({
                          name: `${list.name} (Copia)`,
                          description: list.description || '',
                          isDerived: false,
                          markupPercentage: 0,
                          roundingStep: list.roundingStep ?? 10
                        });
                      }}
                      className="p-2 bg-slate-100 text-slate-600 rounded-xl hover:bg-emerald-600 hover:text-white transition-all"
                      title="Clonar Lista"
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      onClick={() => {
                        setIsEditingPriceList(list.id);
                        setEditPriceList(list);
                        setShowPriceListForm(true);
                      }}
                      className="p-2 bg-slate-100 text-slate-600 rounded-xl hover:bg-blue-600 hover:text-white transition-all"
                      title="Editar Lista"
                    >
                      <Edit3 size={16} />
                    </button>
                  </div>

                  <div className="flex items-center gap-3 mb-6">
                    <div className="w-14 h-14 bg-blue-50 rounded-2xl flex items-center justify-center text-blue-600 group-hover:scale-110 transition-transform">
                      <Tag size={28} />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {list.isDefault && (
                        <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 rounded-lg text-[9px] font-black uppercase tracking-widest">
                          Por Defecto
                        </span>
                      )}
                      {baseList && (
                        <span className="px-2.5 py-1 bg-amber-50 text-amber-700 rounded-lg text-[9px] font-black uppercase tracking-widest">
                          Derivada de {baseList.name} ({list.markupPercentage && list.markupPercentage >= 0 ? '+' : ''}
                          {list.markupPercentage || 0}%)
                        </span>
                      )}
                      {list.isActive === false && (
                        <span className="px-2.5 py-1 bg-slate-200 text-slate-600 rounded-lg text-[9px] font-black uppercase tracking-widest">
                          Inactiva
                        </span>
                      )}
                    </div>
                  </div>

                  <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight mb-2">{list.name}</h3>
                  <p className="text-slate-500 text-xs font-medium mb-6 line-clamp-2">
                    {list.description || 'Sin descripción'}
                  </p>

                  <div className="space-y-2.5 mb-8">
                    <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-slate-400">
                      <span>Redondeo</span>
                      <span className="text-slate-900">
                        {!list.roundingStep || list.roundingStep <= 0 ? 'Exacto' : `Múltiplo de $${list.roundingStep}`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-slate-400">
                      <span>Última actualización</span>
                      <span className="text-slate-900">
                        {format(new Date(list.updatedAt || new Date()), 'dd/MM/yyyy HH:mm')} hs
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={() => exportToPDF(list)}
                      className="flex items-center justify-center gap-2 py-3 bg-slate-50 text-slate-600 rounded-xl text-[9px] font-black uppercase tracking-widest hover:bg-blue-50 hover:text-blue-600 transition-all"
                    >
                      <Download size={14} /> PDF
                    </button>
                    <button
                      onClick={() => fetchPriceHistory(list.id)}
                      className="flex items-center justify-center gap-2 py-3 bg-slate-50 text-slate-600 rounded-xl text-[9px] font-black uppercase tracking-widest hover:bg-slate-900 hover:text-white transition-all"
                    >
                      <HistoryIcon size={14} /> Historial
                    </button>
                    {baseList && (
                      <button
                        onClick={() => handleSyncDerivedList(list)}
                        className="col-span-2 flex items-center justify-center gap-2 py-2.5 bg-amber-50 text-amber-700 rounded-xl text-[9px] font-black uppercase tracking-widest hover:bg-amber-100 transition-all"
                      >
                        <RefreshCw size={13} /> Recalcular desde {baseList.name}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'ARCHIVED' && (
        <div className="space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input
                type="text"
                placeholder="Buscar en el archivo..."
                className="w-full pl-12 pr-4 py-3 bg-white border border-slate-200 rounded-2xl outline-none focus:ring-4 focus:ring-blue-500/10 font-bold text-slate-700 transition-all"
                value={archivedSearchTerm}
                onChange={(e) => setArchivedSearchTerm(e.target.value)}
              />
            </div>
            <button
              onClick={() => setShowArchiveModal(true)}
              className="px-6 py-3 bg-amber-600 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] flex items-center gap-2 hover:bg-amber-700 transition-all shadow-lg whitespace-nowrap"
            >
              <Layers size={16} /> Generar Nueva Copia de Seguridad
            </button>
          </div>

          <div className="bg-white rounded-[2.5rem] border border-slate-200 shadow-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                    <th className="px-6 py-4">Nombre de la Lista</th>
                    <th className="px-6 py-4">Fecha de Archivo</th>
                    <th className="px-6 py-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {archivedLists
                    .filter(
                      (list) =>
                        translateMonthNames(list.name).toLowerCase().includes(archivedSearchTerm.toLowerCase()) ||
                        format(new Date(list.created_at), 'dd/MM/yyyy').includes(archivedSearchTerm)
                    )
                    .map((list) => (
                      <tr key={list.id} className="hover:bg-slate-50 transition-all group">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-amber-50 rounded-xl flex items-center justify-center text-amber-600">
                              <Layers size={20} />
                            </div>
                            <span className="font-bold text-slate-700 text-sm">{translateMonthNames(list.name)}</span>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <span className="text-xs font-bold text-slate-500 bg-slate-100 px-3 py-1 rounded-lg">
                            {format(new Date(list.created_at), 'dd/MM/yyyy HH:mm')} hs
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              onClick={() => setViewingArchivedList(list)}
                              className="p-2 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-all"
                              title="Ver Detalle"
                            >
                              <FileText size={18} />
                            </button>
                            <button
                              onClick={() => exportArchivedListToPDF(list)}
                              className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all"
                              title="Descargar PDF"
                            >
                              <Download size={18} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  {archivedLists.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-6 py-20 text-center">
                        <div className="bg-slate-50 w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4 text-slate-200">
                          <Layers size={32} />
                        </div>
                        <p className="text-slate-300 font-black uppercase tracking-widest text-xs">No hay listas archivadas</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Nuevo / Editar Producto */}
      {showNewForm && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl rounded-[2.5rem] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-6 md:p-8 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">
                {isEditing ? 'Editar Producto' : 'Nuevo Producto'}
              </h2>
              <button onClick={() => setShowNewForm(false)} className="p-2 hover:bg-slate-100 rounded-xl transition-all">
                <X size={20} className="text-slate-400" />
              </button>
            </div>

            <div className="p-6 md:p-8 space-y-5 overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">SKU / Código Interno</label>
                  <input
                    type="text"
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.sku || ''}
                    onChange={(e) => setEditProduct({ ...editProduct, sku: e.target.value })}
                    placeholder="Ej: LF-PAN-001"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Código de Barras (EAN)</label>
                  <input
                    type="text"
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.barcode || ''}
                    onChange={(e) => setEditProduct({ ...editProduct, barcode: e.target.value })}
                    placeholder="Ej: 7791234567890"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Nombre del Producto</label>
                <input
                  type="text"
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none focus:ring-4 focus:ring-blue-500/10"
                  value={editProduct.name || ''}
                  onChange={(e) => setEditProduct({ ...editProduct, name: e.target.value })}
                  placeholder="Ej: Pan de Molde Blanco 500g"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Marca</label>
                  <select
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.brand || availableBrands[0] || 'La Fornarina'}
                    onChange={(e) => setEditProduct({ ...editProduct, brand: e.target.value })}
                  >
                    {availableBrands.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Categoría</label>
                  <select
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.category || availableCategories[0] || 'ESPECIALIDADES'}
                    onChange={(e) => setEditProduct({ ...editProduct, category: e.target.value })}
                  >
                    {availableCategories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Unidad</label>
                  <select
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.unit || 'UN'}
                    onChange={(e) => setEditProduct({ ...editProduct, unit: e.target.value as ProductUnit })}
                  >
                    <option value="UN">Unidad (UN)</option>
                    <option value="PACK">Pack</option>
                    <option value="CAJA">Caja</option>
                    <option value="KG">Kilogramo (KG)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Unid. / Bulto</label>
                  <input
                    type="number"
                    min={1}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.unitsPerPack ?? 1}
                    onChange={(e) => setEditProduct({ ...editProduct, unitsPerPack: parseInt(e.target.value) || 1 })}
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Costo ($)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.costPrice ?? 0}
                    onChange={(e) => setEditProduct({ ...editProduct, costPrice: parseFloat(e.target.value) || 0 })}
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Alícuota IVA</label>
                  <select
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={editProduct.taxRate ?? 21}
                    onChange={(e) => setEditProduct({ ...editProduct, taxRate: parseFloat(e.target.value) })}
                  >
                    <option value={21}>21%</option>
                    <option value={10.5}>10.5%</option>
                    <option value={0}>0% (Exento)</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <label className="flex-1 flex items-center gap-3 p-4 bg-blue-50 rounded-2xl border border-blue-100 cursor-pointer">
                  <input
                    type="checkbox"
                    className="w-5 h-5 rounded-lg text-blue-600"
                    checked={editProduct.bonusEnabled ?? true}
                    onChange={(e) => setEditProduct({ ...editProduct, bonusEnabled: e.target.checked })}
                  />
                  <span className="text-xs font-bold text-blue-800">Bonificación Activa (Regalo por cantidad)</span>
                </label>
                <label className="flex items-center gap-3 p-4 bg-slate-50 rounded-2xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    className="w-5 h-5 rounded-lg text-emerald-600"
                    checked={editProduct.isActive ?? true}
                    onChange={(e) => setEditProduct({ ...editProduct, isActive: e.target.checked })}
                  />
                  <span className="text-xs font-bold text-slate-700">Producto Activo</span>
                </label>
              </div>

              {editProduct.bonusEnabled && (
                <div className="p-5 bg-slate-50 rounded-3xl border border-slate-200 space-y-4">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Configuración de Regalo (Ej: 10+1)</p>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-[9px] font-bold text-slate-500 uppercase mb-1 block">Mínimo para Regalo</label>
                      <input
                        type="number"
                        className="w-full px-4 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-700"
                        value={editProduct.bonusThreshold ?? 20}
                        onChange={(e) =>
                          setEditProduct({ ...editProduct, bonusThreshold: e.target.value === '' ? 0 : parseInt(e.target.value) })
                        }
                      />
                    </div>
                    <div>
                      <label className="text-[9px] font-bold text-slate-500 uppercase mb-1 block">% de Regalo</label>
                      <div className="relative">
                        <input
                          type="number"
                          className="w-full px-4 py-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-700"
                          value={editProduct.bonusPercentage ?? 10}
                          onChange={(e) =>
                            setEditProduct({ ...editProduct, bonusPercentage: e.target.value === '' ? 0 : parseInt(e.target.value) })
                          }
                        />
                        <span className="absolute right-4 top-1/2 -translate-y-1/2 font-bold text-slate-400">%</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="p-6 bg-slate-50 flex gap-3 border-t border-slate-100">
              <button
                onClick={() => setShowNewForm(false)}
                className="flex-1 py-4 bg-white text-slate-500 font-black uppercase tracking-widest text-[10px] rounded-2xl border border-slate-200 hover:bg-slate-100 transition-all"
              >
                Cancelar
              </button>
              <button
                onClick={handleSaveProduct}
                disabled={loading}
                className="flex-1 py-4 bg-slate-900 text-white font-black uppercase tracking-widest text-[10px] rounded-2xl hover:bg-blue-600 transition-all shadow-xl flex items-center justify-center gap-2"
              >
                {loading ? 'Guardando...' : <Save size={16} />} Guardar Producto
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Nueva / Editar Lista de Precios */}
      {showPriceListForm && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-[2.5rem] shadow-2xl overflow-hidden">
            <div className="p-6 md:p-8 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">
                {isEditingPriceList ? 'Editar Lista de Precios' : 'Nueva Lista de Precios'}
              </h2>
              <button onClick={() => setShowPriceListForm(false)} className="p-2 hover:bg-slate-100 rounded-xl transition-all">
                <X size={20} className="text-slate-400" />
              </button>
            </div>
            <div className="p-6 md:p-8 space-y-5">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Nombre de la Lista</label>
                <input
                  type="text"
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                  value={editPriceList.name || ''}
                  onChange={(e) => setEditPriceList({ ...editPriceList, name: e.target.value })}
                  placeholder="Ej: Lista Minorista"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Descripción</label>
                <textarea
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none min-h-[80px]"
                  value={editPriceList.description || ''}
                  onChange={(e) => setEditPriceList({ ...editPriceList, description: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Lista Base (Opcional)</label>
                  <select
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none text-xs"
                    value={editPriceList.baseListId || ''}
                    onChange={(e) => setEditPriceList({ ...editPriceList, baseListId: e.target.value || null })}
                  >
                    <option value="">Independiente (manual)</option>
                    {priceLists
                      .filter((l) => l.id !== isEditingPriceList && !l.baseListId)
                      .map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">
                    Variación % sobre Base
                  </label>
                  <input
                    type="number"
                    disabled={!editPriceList.baseListId}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none disabled:opacity-40"
                    value={editPriceList.markupPercentage ?? 0}
                    onChange={(e) => setEditPriceList({ ...editPriceList, markupPercentage: parseFloat(e.target.value) || 0 })}
                    placeholder="Ej: -15 o +10"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 items-center">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Redondeo</label>
                  <select
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none text-xs"
                    value={editPriceList.roundingStep ?? 10}
                    onChange={(e) => setEditPriceList({ ...editPriceList, roundingStep: parseInt(e.target.value) })}
                  >
                    <option value={0}>Exacto (2 decimales)</option>
                    <option value={1}>Entero ($1)</option>
                    <option value={10}>Múltiplo de $10</option>
                    <option value={50}>Múltiplo de $50</option>
                    <option value={100}>Múltiplo de $100</option>
                  </select>
                </div>
                <div className="space-y-2 pt-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editPriceList.isDefault ?? false}
                      onChange={(e) => setEditPriceList({ ...editPriceList, isDefault: e.target.checked })}
                    />
                    <span className="text-xs font-bold text-slate-700">Lista por defecto</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editPriceList.isActive ?? true}
                      onChange={(e) => setEditPriceList({ ...editPriceList, isActive: e.target.checked })}
                    />
                    <span className="text-xs font-bold text-slate-700">Lista activa</span>
                  </label>
                </div>
              </div>
            </div>
            <div className="p-6 bg-slate-50 flex gap-3 border-t border-slate-100">
              <button
                onClick={() => setShowPriceListForm(false)}
                className="flex-1 py-4 bg-white text-slate-500 font-black uppercase tracking-widest text-[10px] rounded-2xl border border-slate-200"
              >
                Cancelar
              </button>
              <button
                onClick={handleSavePriceList}
                disabled={loading}
                className="flex-1 py-4 bg-blue-600 text-white font-black uppercase tracking-widest text-[10px] rounded-2xl hover:bg-blue-700 shadow-xl flex items-center justify-center gap-2"
              >
                <Save size={16} /> Guardar Lista
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Clonar Lista */}
      {cloneSourceList && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-[2.5rem] shadow-2xl overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-slate-800 uppercase">Clonar Lista</h2>
                <p className="text-[10px] font-bold text-slate-400 uppercase">Origen: {cloneSourceList.name}</p>
              </div>
              <button onClick={() => setCloneSourceList(null)} className="p-2 hover:bg-slate-100 rounded-xl">
                <X size={20} className="text-slate-400" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Nombre Nuevo</label>
                <input
                  type="text"
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700"
                  value={cloneConfig.name}
                  onChange={(e) => setCloneConfig({ ...cloneConfig, name: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Ajuste %</label>
                  <input
                    type="number"
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700"
                    value={cloneConfig.markupPercentage}
                    onChange={(e) => setCloneConfig({ ...cloneConfig, markupPercentage: parseFloat(e.target.value) || 0 })}
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Redondeo</label>
                  <select
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 text-xs"
                    value={cloneConfig.roundingStep}
                    onChange={(e) => setCloneConfig({ ...cloneConfig, roundingStep: parseInt(e.target.value) })}
                  >
                    <option value={0}>Exacto</option>
                    <option value={10}>$10</option>
                    <option value={50}>$50</option>
                    <option value={100}>$100</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 p-3 bg-amber-50 rounded-2xl border border-amber-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cloneConfig.isDerived}
                  onChange={(e) => setCloneConfig({ ...cloneConfig, isDerived: e.target.checked })}
                />
                <span className="text-xs font-bold text-amber-800">
                  Mantener vinculada como lista derivada (se actualiza sola cuando cambia la base)
                </span>
              </label>
            </div>
            <div className="p-6 bg-slate-50 flex gap-3">
              <button
                onClick={() => setCloneSourceList(null)}
                className="flex-1 py-3 bg-white text-slate-500 font-black uppercase text-[10px] rounded-2xl border border-slate-200"
              >
                Cancelar
              </button>
              <button
                onClick={handleClonePriceList}
                disabled={loading}
                className="flex-1 py-3 bg-emerald-600 text-white font-black uppercase text-[10px] rounded-2xl hover:bg-emerald-700 flex items-center justify-center gap-2"
              >
                <Copy size={14} /> Clonar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Maestros de Marcas y Categorías */}
      {showMastersModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl rounded-[2.5rem] shadow-2xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">Maestros de Catálogo</h2>
              <button onClick={() => setShowMastersModal(false)} className="p-2 hover:bg-slate-100 rounded-xl">
                <X size={20} className="text-slate-400" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-500">Marcas</h3>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Nueva marca..."
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                    value={newBrandName}
                    onChange={(e) => setNewBrandName(e.target.value)}
                  />
                  <button
                    onClick={handleAddBrand}
                    className="px-3 py-2 bg-slate-900 text-white rounded-xl text-xs font-black"
                  >
                    +
                  </button>
                </div>
                <div className="space-y-1.5 max-h-60 overflow-y-auto">
                  {brands.map((b) => (
                    <div key={b.id} className="flex items-center justify-between px-3 py-2 bg-slate-50 rounded-xl">
                      <span className={`text-xs font-bold ${b.isActive ? 'text-slate-700' : 'text-slate-400 line-through'}`}>
                        {b.name}
                      </span>
                      <button
                        onClick={() => handleToggleBrand(b)}
                        className="text-[10px] font-black uppercase text-blue-600"
                      >
                        {b.isActive ? 'Desactivar' : 'Activar'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-500">Categorías</h3>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Nueva categoría..."
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold uppercase"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                  />
                  <button
                    onClick={handleAddCategory}
                    className="px-3 py-2 bg-slate-900 text-white rounded-xl text-xs font-black"
                  >
                    +
                  </button>
                </div>
                <div className="space-y-1.5 max-h-60 overflow-y-auto">
                  {categories.map((c) => (
                    <div key={c.id} className="flex items-center justify-between px-3 py-2 bg-slate-50 rounded-xl">
                      <span className={`text-xs font-bold ${c.isActive ? 'text-slate-700' : 'text-slate-400 line-through'}`}>
                        {c.name}
                      </span>
                      <button
                        onClick={() => handleToggleCategory(c)}
                        className="text-[10px] font-black uppercase text-blue-600"
                      >
                        {c.isActive ? 'Desactivar' : 'Activar'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Vista Previa Importación Excel */}
      {importPreview && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-3xl rounded-[2.5rem] shadow-2xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-black text-slate-800 uppercase">Vista Previa de Importación</h2>
                <p className="text-xs font-bold text-slate-400">{importPreview.length} productos con cambios detectados</p>
              </div>
              <button onClick={() => setImportPreview(null)} className="p-2 hover:bg-slate-100 rounded-xl">
                <X size={20} className="text-slate-400" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-3">
              {importPreview.map((row) => (
                <div key={row.productId} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black text-slate-800 uppercase">{row.name}</p>
                    <span className="text-[10px] font-bold text-slate-400">{row.sku}</span>
                  </div>
                  {row.costPrice !== undefined && (
                    <p className="text-[11px] font-bold text-blue-600">Nuevo Costo: ${row.costPrice.toLocaleString('es-AR')}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {row.prices.map((pc) => (
                      <span
                        key={pc.listId}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                          pc.warning ? 'bg-amber-100 text-amber-800' : 'bg-white border border-slate-200 text-slate-700'
                        }`}
                      >
                        {pc.listName}: ${pc.oldPrice} → ${pc.newPrice} {pc.warning ? `(${pc.warning})` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="p-6 bg-slate-50 flex gap-3 border-t border-slate-100">
              <button
                onClick={() => setImportPreview(null)}
                className="flex-1 py-3 bg-white text-slate-500 font-black uppercase text-[10px] rounded-2xl border border-slate-200"
              >
                Cancelar
              </button>
              <button
                onClick={confirmImportChanges}
                disabled={loading}
                className="flex-1 py-3 bg-emerald-600 text-white font-black uppercase text-[10px] rounded-2xl hover:bg-emerald-700"
              >
                {loading ? 'Aplicando...' : 'Confirmar Importación'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Actualización Masiva */}
      <AnimatePresence>
        {showMassiveUpdate && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-white w-full max-w-2xl rounded-[2rem] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="p-6 md:p-8 overflow-y-auto">
                <div className="flex justify-between items-start mb-6">
                  <div>
                    <h2 className="text-2xl md:text-3xl font-black text-slate-900 uppercase tracking-tight">Actualización Masiva</h2>
                    <p className="text-slate-400 font-bold uppercase text-xs tracking-widest">
                      Transacción atómica con propagación a listas derivadas
                    </p>
                  </div>
                  <button
                    onClick={() => setShowMassiveUpdate(false)}
                    className="p-3 bg-slate-50 text-slate-400 rounded-xl hover:bg-red-50 hover:text-red-500 transition-all"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Lista de Precios</label>
                    <select
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                      value={massiveUpdateConfig.listId}
                      onChange={(e) => setMassiveUpdateConfig({ ...massiveUpdateConfig, listId: e.target.value })}
                    >
                      <option value="ALL">Todas las Listas Base</option>
                      {activePriceLists.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Marca</label>
                    <select
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                      value={massiveUpdateConfig.brand}
                      onChange={(e) => setMassiveUpdateConfig({ ...massiveUpdateConfig, brand: e.target.value })}
                    >
                      <option value="ALL">Todas las Marcas</option>
                      {availableBrands.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Categoría</label>
                    <select
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                      value={massiveUpdateConfig.category}
                      onChange={(e) => setMassiveUpdateConfig({ ...massiveUpdateConfig, category: e.target.value })}
                    >
                      <option value="ALL">Todas las Categorías</option>
                      {availableCategories.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Redondeo</label>
                    <select
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                      value={massiveUpdateConfig.roundStep}
                      onChange={(e) => setMassiveUpdateConfig({ ...massiveUpdateConfig, roundStep: parseInt(e.target.value) })}
                    >
                      <option value={0}>Exacto (2 decimales)</option>
                      <option value={1}>Entero ($1)</option>
                      <option value={10}>Múltiplo de $10</option>
                      <option value={50}>Múltiplo de $50</option>
                      <option value={100}>Múltiplo de $100</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Operación</label>
                    <div className="flex p-1 bg-slate-100 rounded-2xl">
                      <button
                        onClick={() => setMassiveUpdateConfig({ ...massiveUpdateConfig, operation: 'PERCENTAGE' })}
                        className={`flex-1 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                          massiveUpdateConfig.operation === 'PERCENTAGE' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-400'
                        }`}
                      >
                        Porcentaje (%)
                      </button>
                      <button
                        onClick={() => setMassiveUpdateConfig({ ...massiveUpdateConfig, operation: 'FIXED' })}
                        className={`flex-1 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                          massiveUpdateConfig.operation === 'FIXED' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-400'
                        }`}
                      >
                        Monto Fijo ($)
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1.5 block">Valor del Cambio</label>
                    <div className="relative">
                      <input
                        type="number"
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                        value={massiveUpdateConfig.value || ''}
                        onChange={(e) => setMassiveUpdateConfig({ ...massiveUpdateConfig, value: parseFloat(e.target.value) || 0 })}
                        placeholder={massiveUpdateConfig.operation === 'PERCENTAGE' ? 'Ej: 15 o -5' : 'Ej: 500'}
                      />
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 font-black text-slate-400">
                        {massiveUpdateConfig.operation === 'PERCENTAGE' ? '%' : '$'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Simulación previa */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 mb-6">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">
                    Simulación: {massivePreview.productsCount} productos en {massivePreview.listsCount} lista(s)
                  </p>
                  {massivePreview.samples.length > 0 && massiveUpdateConfig.value !== 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {massivePreview.samples.map((s, idx) => (
                        <div key={idx} className="bg-white px-3 py-2 rounded-xl border border-slate-100 flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-700 truncate pr-2">{s.name}</span>
                          <span className="font-black text-blue-600 shrink-0">
                            ${s.oldP} → ${s.newP}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 font-medium">Ingresa un valor para previsualizar el impacto.</p>
                  )}
                </div>

                <div className="bg-blue-50 rounded-[2rem] p-5 border border-blue-100 mb-6">
                  <div className="flex items-center gap-3 mb-3">
                    <ClockIcon size={18} className="text-blue-600" />
                    <p className="text-xs font-black text-blue-900 uppercase tracking-widest">Programar para fecha futura (opcional)</p>
                  </div>
                  <input
                    type="datetime-local"
                    className="w-full px-4 py-3 bg-white border border-blue-200 rounded-2xl font-bold text-slate-700 outline-none"
                    value={massiveUpdateConfig.scheduledFor}
                    onChange={(e) => setMassiveUpdateConfig({ ...massiveUpdateConfig, scheduledFor: e.target.value })}
                  />
                </div>

                <div className="flex flex-col md:flex-row gap-4">
                  <button
                    onClick={() => handleMassiveUpdate(false)}
                    disabled={loading || massiveUpdateConfig.value === 0}
                    className="flex-1 py-4 bg-slate-900 text-white font-black uppercase tracking-[0.2em] text-[10px] rounded-2xl shadow-xl hover:bg-blue-600 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <ZapIcon size={18} /> Aplicar Ahora
                  </button>
                  <button
                    onClick={() => handleMassiveUpdate(true)}
                    disabled={loading || massiveUpdateConfig.value === 0}
                    className="flex-1 py-4 bg-blue-600 text-white font-black uppercase tracking-[0.2em] text-[10px] rounded-2xl shadow-xl hover:bg-blue-700 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Calendar size={18} /> Programar Cambio
                  </button>
                </div>

                {scheduledJobs.filter((j) => j.status === 'PENDING').length > 0 && (
                  <div className="mt-6 pt-6 border-t border-slate-100">
                    <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">Cambios Programados</h3>
                    <div className="space-y-2">
                      {scheduledJobs
                        .filter((j) => j.status === 'PENDING')
                        .map((job) => (
                          <div key={job.id} className="bg-slate-50 p-3 rounded-2xl border border-slate-200 flex items-center justify-between">
                            <div>
                              <p className="text-[10px] font-black text-slate-800 uppercase">
                                {job.operation === 'PERCENTAGE' ? `${job.value >= 0 ? '+' : ''}${job.value}%` : `$${job.value}`} en{' '}
                                {job.priceListId === 'ALL' ? 'Todas' : priceLists.find((l) => l.id === job.priceListId)?.name}
                                {job.brand ? ` • ${job.brand}` : ''}
                                {job.category ? ` • ${job.category}` : ''}
                              </p>
                              <p className="text-[9px] font-bold text-slate-400 uppercase">
                                Ejecución: {format(new Date(job.scheduledFor), 'dd/MM HH:mm')} hs
                              </p>
                            </div>
                            <button
                              onClick={() => cancelJob(job.id)}
                              className="p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}

        {/* Modal Historial de Precios */}
        {viewingHistory && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-6"
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-white w-full max-w-2xl rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
            >
              <div className="p-8 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                <div className="flex items-center gap-4">
                  <button onClick={() => setViewingHistory(null)} className="p-2 hover:bg-white rounded-xl transition-all shadow-sm">
                    <ArrowLeft size={20} className="text-slate-600" />
                  </button>
                  <div>
                    <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">Historial de Precios</h2>
                    <p className="text-[10px] font-black text-blue-600 uppercase tracking-widest">
                      {priceLists.find((l) => l.id === viewingHistory)?.name}
                    </p>
                  </div>
                </div>
                <div className="w-12 h-12 bg-blue-100 rounded-2xl flex items-center justify-center text-blue-600">
                  <HistoryIcon size={24} />
                </div>
              </div>

              <div className="flex-1 overflow-auto p-8">
                {priceHistory.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-300 space-y-4">
                    <Calendar size={48} />
                    <p className="font-black uppercase tracking-widest text-xs">No hay cambios registrados aún</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {priceHistory.map((item) => {
                      const product = products.find((p) => p.id === item.productId);
                      const oldP = item.oldPrice ?? item.price;
                      return (
                        <div
                          key={item.id}
                          className="p-4 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between hover:bg-white hover:shadow-md transition-all"
                        >
                          <div>
                            <p className="font-black text-slate-800 uppercase text-xs">{product?.name || 'Producto Eliminado'}</p>
                            <p className="text-[9px] font-bold text-slate-400 uppercase">
                              {format(new Date(item.effectiveDate), 'dd/MM/yyyy HH:mm')} hs
                              {item.changedBy ? ` • Por: ${item.changedBy}` : ''}
                              {item.reason ? ` • ${item.reason}` : ''}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-sm font-black text-slate-900">
                              ${oldP.toLocaleString('es-AR')}
                              {item.newPrice !== undefined ? ` → $${item.newPrice.toLocaleString('es-AR')}` : ''}
                            </p>
                            <p className="text-[9px] font-black text-blue-500 uppercase tracking-widest">
                              {item.newPrice !== undefined ? 'Anterior → Nuevo' : 'Precio Anterior'}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="p-6 bg-slate-50 border-t border-slate-100">
                <button
                  onClick={() => setViewingHistory(null)}
                  className="w-full py-4 bg-slate-900 text-white font-black uppercase tracking-widest text-[10px] rounded-2xl hover:bg-blue-600 transition-all shadow-xl"
                >
                  Cerrar Historial
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modales de Archivo Histórico y Eliminación */}
      {showArchiveModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-md rounded-[2.5rem] shadow-2xl overflow-hidden">
            <div className="p-8 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">Crear Copia de Seguridad</h2>
              <button onClick={() => setShowArchiveModal(false)} className="p-2 hover:bg-slate-100 rounded-xl">
                <X size={20} className="text-slate-400" />
              </button>
            </div>
            <div className="p-8">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-2 block">
                Seleccionar Lista a Archivar
              </label>
              <select
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-700 outline-none"
                value={selectedListToArchive}
                onChange={(e) => setSelectedListToArchive(e.target.value)}
              >
                <option value="">Seleccione una lista...</option>
                <option value="ALL">TODAS LAS LISTAS (Copia Masiva)</option>
                {priceLists.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
            <div className="p-8 bg-slate-50 flex gap-3">
              <button
                onClick={() => setShowArchiveModal(false)}
                className="flex-1 py-4 bg-white text-slate-500 font-black uppercase text-[10px] rounded-2xl border border-slate-200"
              >
                Cancelar
              </button>
              <button
                onClick={handleArchiveList}
                disabled={!selectedListToArchive}
                className="flex-1 py-4 bg-amber-600 text-white font-black uppercase text-[10px] rounded-2xl disabled:opacity-50"
              >
                Guardar Copia
              </button>
            </div>
          </div>
        </div>
      )}

      {viewingArchivedList && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-4xl rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
            <div className="p-8 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <div>
                <h2 className="text-2xl font-black text-slate-800 uppercase tracking-tight">
                  {translateMonthNames(viewingArchivedList.name)}
                </h2>
                <p className="text-slate-400 font-bold uppercase text-xs tracking-widest">
                  Archivado el {format(new Date(viewingArchivedList.created_at), 'dd/MM/yyyy HH:mm')}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => exportArchivedListToPDF(viewingArchivedList)}
                  className="p-3 bg-blue-50 text-blue-600 rounded-xl hover:bg-blue-100"
                >
                  <Download size={20} />
                </button>
                <button
                  onClick={() => setViewingArchivedList(null)}
                  className="p-3 bg-white text-slate-400 rounded-xl hover:bg-red-50 hover:text-red-500"
                >
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto p-8">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                    <th className="px-4 py-3">Producto</th>
                    <th className="px-4 py-3">Marca</th>
                    <th className="px-4 py-3">Categoría</th>
                    <th className="px-4 py-3 text-right">Precio Histórico</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products
                    .filter((p) => viewingArchivedList.prices_snapshot[p.id] !== undefined)
                    .map((product) => (
                      <tr key={product.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-bold text-slate-700 text-xs">{product.name}</td>
                        <td className="px-4 py-3 text-[10px] font-black text-slate-400 uppercase">{product.brand}</td>
                        <td className="px-4 py-3 text-[10px] font-black text-slate-400 uppercase">{product.category}</td>
                        <td className="px-4 py-3 text-right font-black text-slate-900 text-sm">
                          ${viewingArchivedList.prices_snapshot[product.id].toLocaleString('es-AR')}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteProduct && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-md rounded-[2.5rem] shadow-2xl overflow-hidden">
            <div className="p-8 text-center">
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} />
              </div>
              <h2 className="text-2xl font-black text-slate-800 uppercase tracking-tight mb-2">¿Eliminar Producto?</h2>
              <p className="text-slate-500 font-medium">
                ¿Eliminar <span className="font-bold text-slate-800">{confirmDeleteProduct.name}</span>? Si tiene pedidos, te recomendamos desactivarlo.
              </p>
            </div>
            <div className="p-6 bg-slate-50 flex gap-3">
              <button
                onClick={() => setConfirmDeleteProduct(null)}
                className="flex-1 py-4 bg-white text-slate-500 font-black uppercase text-[10px] rounded-2xl border border-slate-200"
              >
                Cancelar
              </button>
              <button
                onClick={async () => {
                  setLoading(true);
                  try {
                    const { count } = await supabase
                      .from('order_items')
                      .select('*', { count: 'exact', head: true })
                      .eq('product_id', confirmDeleteProduct.id);
                    if (count && count > 0) {
                      alert('No se puede eliminar porque tiene pedidos asociados. Usa el botón de desactivar.');
                      setConfirmDeleteProduct(null);
                      return;
                    }
                    const { count: cnCount } = await supabase
                      .from('credit_note_items')
                      .select('*', { count: 'exact', head: true })
                      .eq('product_id', confirmDeleteProduct.id);
                    if (cnCount && cnCount > 0) {
                      alert('No se puede eliminar porque tiene notas de crédito asociadas.');
                      setConfirmDeleteProduct(null);
                      return;
                    }
                    await supabase.from('product_prices').delete().eq('product_id', confirmDeleteProduct.id);
                    await supabase.from('price_history').delete().eq('product_id', confirmDeleteProduct.id);
                    const { error } = await supabase.from('products').delete().eq('id', confirmDeleteProduct.id);
                    if (error) throw error;
                    onRefresh();
                    setConfirmDeleteProduct(null);
                  } catch {
                    alert('Error al eliminar el producto.');
                  } finally {
                    setLoading(false);
                  }
                }}
                disabled={loading}
                className="flex-1 py-4 bg-red-600 text-white font-black uppercase text-[10px] rounded-2xl hover:bg-red-700"
              >
                {loading ? 'Eliminando...' : 'Sí, Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductManagement;
