import { SalesType, PaymentType } from '../enum/salesEnum';

export interface InventoryLine {
  id: string;
  name: string;
  category: SalesType.DRINK | SalesType.SNACK;
  quantity: number;
  priceCents: number;
  unitPriceCents: number;
  reason?: string;
}

export interface ISales {
  PK: string;
  SK: string;
  quantity: number;
  totalAmount: number;
  paymentType: PaymentType;
  discount?: number;
  comment?: string;
  score?: string;
  type: SalesType;
  gameType: string;
  createdBy: string;
  items?: InventoryLine[];
}
