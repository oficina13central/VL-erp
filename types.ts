
export enum UserRole {
  DISTRIBUTOR = 'DISTRIBUIDOR',
  GATE = 'PORTERIA',
  ORDER_CENTER = 'CENTRO_PEDIDOS',
  FACTORY = 'PRODUCCION',
  DISPATCH = 'DESPACHO',
  COLLECTION = 'COBRANZA',
  MANAGER = 'GERENTE',
  ADMIN = 'ADMINISTRADOR'
}

export type CustomerType = 'DISTRIBUIDOR' | 'SUPERMERCADO' | 'COMERCIO' | 'SUCURSAL' | 'DIRECTO';

export const CustomerTypeLabels: Record<CustomerType, string> = {
  DISTRIBUIDOR: 'Distribuidor',
  SUPERMERCADO: 'Supermercado',
  COMERCIO: 'Comercio / Minorista',
  SUCURSAL: 'Sucursal',
  DIRECTO: 'Cliente Directo'
};

export type TaxCondition = 'RESPONSABLE_INSCRIPTO' | 'MONOTRIBUTISTA' | 'EXENTO' | 'CONSUMIDOR_FINAL';

export const TaxConditionLabels: Record<TaxCondition, string> = {
  RESPONSABLE_INSCRIPTO: 'Resp. Inscripto',
  MONOTRIBUTISTA: 'Monotributista',
  EXENTO: 'Exento',
  CONSUMIDOR_FINAL: 'Consumidor Final'
};

export type DocumentType = 'COMANDA' | 'REMITO' | 'FACTURA_A' | 'FACTURA_B' | 'FACTURA_C' | 'COMPROBANTE_X';

export const DocumentTypeLabels: Record<DocumentType, string> = {
  COMANDA: 'Comanda de Producción',
  REMITO: 'Remito de Entrega',
  FACTURA_A: 'Factura A',
  FACTURA_B: 'Factura B',
  FACTURA_C: 'Factura C',
  COMPROBANTE_X: 'Comprobante X'
};

export interface AppUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isApproved: boolean;
  createdAt: string;
  address?: string;
  phone?: string;
  cuit?: string;
}

export enum OrderStatus {
  PENDING = 'PENDING',
  VALIDATED = 'VALIDATED',
  DISPATCHED = 'DISPATCHED',
  PAID_PARTIAL = 'PAID_PARTIAL',
  PAID_FULL = 'PAID_FULL',
  CANCELLED = 'CANCELLED'
}

export const OrderStatusLabels: Record<OrderStatus, string> = {
  [OrderStatus.PENDING]: 'PENDIENTE',
  [OrderStatus.VALIDATED]: 'VALIDADO',
  [OrderStatus.DISPATCHED]: 'DESPACHADO',
  [OrderStatus.PAID_PARTIAL]: 'PAGO PARCIAL',
  [OrderStatus.PAID_FULL]: 'PAGADO',
  [OrderStatus.CANCELLED]: 'CANCELADO'
};

export const OrderStatusColors: Record<OrderStatus, string> = {
  [OrderStatus.PENDING]: 'bg-amber-50 text-amber-600 border-amber-100',
  [OrderStatus.VALIDATED]: 'bg-blue-50 text-blue-600 border-blue-100',
  [OrderStatus.DISPATCHED]: 'bg-green-50 text-green-600 border-green-100',
  [OrderStatus.PAID_PARTIAL]: 'bg-teal-50 text-teal-600 border-teal-100',
  [OrderStatus.PAID_FULL]: 'bg-emerald-50 text-emerald-600 border-emerald-100',
  [OrderStatus.CANCELLED]: 'bg-red-50 text-red-600 border-red-100'
};

export interface BonusConfig {
  threshold: number;
  percentage: number;
}

export type ProductUnit = 'UN' | 'KG' | 'CAJA' | 'PACK';

export interface BrandItem {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder?: number;
}

export interface CategoryItem {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder?: number;
}

export interface Product {
  id: string;
  sku?: string;
  name: string;
  brand: string;
  category: string;
  barcode?: string;
  unit?: ProductUnit;
  unitsPerPack?: number;
  costPrice?: number;
  taxRate?: number;
  isActive?: boolean;
  bonusEnabled: boolean;
  bonusThreshold?: number; 
  bonusPercentage?: number;
  prices: { [priceListId: string]: number };
}

export interface PriceList {
  id: string;
  name: string;
  description: string;
  isActive?: boolean;
  isDefault?: boolean;
  baseListId?: string | null;
  markupPercentage?: number;
  roundingStep?: number;
  updatedAt: string;
}

export interface PriceHistory {
  id: string;
  priceListId: string;
  productId: string;
  price: number;
  oldPrice?: number;
  newPrice?: number;
  changedBy?: string;
  reason?: string;
  effectiveDate: string;
}

export interface OrderItem {
  id: string;
  productId: string;
  quantity: number;
  bonusQuantity: number;
  unitPrice: number;
}

export interface Order {
  id: string;
  customerId: string;
  customerName: string;
  status: OrderStatus;
  items: OrderItem[];
  totalAmount: number;
  paidAmount: number;
  createdAt: string;
  signatureUrl?: string;
  pdfUrl?: string;
  replacedOrderId?: string;
  isCorrection?: boolean;
  deliveryDate?: string;
  documentType?: DocumentType;
  documentNumber?: string;
  notes?: string;
}

export interface Customer {
  id: string;
  name: string;
  groupId: string;
  priceListId: string;
  balance: number;
  isBlocked: boolean;
  creditLimit?: number;
  address?: string;
  phone?: string;
  cuit?: string;
  customerType?: CustomerType;
  taxCondition?: TaxCondition;
}

export interface GateEntryItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  reason: string;
}

export interface GateEntry {
  id: string;
  customerId: string;
  customerName: string;
  items: GateEntryItem[];
  status: 'PENDING' | 'VALIDATED' | 'CONVERTED';
  createdAt: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  userId: string;
  action: string;
  targetId: string;
  oldValue: string;
  newValue: string;
}

export interface PaymentReceipt {
  id: string;
  customerId: string;
  customerName: string;
  amount: number;
  cashAmount: number;
  transferAmount: number;
  ivaBoletasAmount?: number;
  paymentMode: 'FIFO' | 'MANUAL';
  orderIds: string[];
  collectedBy: string;
  details?: { orderId: string, amountApplied: number, remainingBefore: number, remainingAfter: number }[];
  createdAt: string;
}

export interface CreditNoteItem {
  id: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface CreditNote {
  id: string;
  orderId: string;
  customerId: string;
  customerName: string;
  items: CreditNoteItem[];
  totalAmount: number;
  reason: string;
  createdAt: string;
}

export interface PriceUpdateJob {
  id: string;
  priceListId: string;
  category?: string;
  brand?: string;
  operation: 'PERCENTAGE' | 'FIXED';
  value: number;
  roundStep?: number;
  createdBy?: string;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
  scheduledFor: string;
  createdAt: string;
}

export interface CashSession {
  id: string;
  openedAt: string;
  closedAt?: string;
  openedBy: string;
  closedBy?: string;
  initialCash: number;
  finalCashReported?: number;
  expectedCash?: number;
  totalCashPayments: number;
  totalTransferPayments: number;
  totalIvaBoletasPayments?: number;
  notes?: string;
}
