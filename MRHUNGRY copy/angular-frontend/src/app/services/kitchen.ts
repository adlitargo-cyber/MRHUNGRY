import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type KitchenRole = 'customer' | 'guest' | 'cashier' | 'owner' | 'admin';

export interface KitchenUser {
  id: number;
  user_id: number;
  email?: string;
  username: string;
  role: KitchenRole;
  points_balance: number;
}

export interface RawProductRow {
  product_id?: number;
  id?: number;
  sku?: string;
  name: string;
  category_name?: string;
  category?: string;
  description?: string;
  desc?: string;
  price: number | string;
  stock_quantity?: number;
  is_available?: number | boolean;
  isAvailable?: number | boolean;
  options_json?: string | string[] | null;
  options?: string[];
  option_limit?: number;
  optionLimit?: number;
}

export interface KitchenProduct {
  id: number;
  product_id: number;
  sku: string;
  name: string;
  category_name: string;
  categoryName: string;
  description: string;
  desc: string;
  price: number;
  stock_quantity: number;
  is_available: boolean;
  isAvailable: boolean;
  options: string[];
  hasOptions: boolean;
  option_limit: number;
  optionLimit: number;
}

export interface CartItem {
  cartItemId: string;
  product_id: number;
  name: string;
  price: number;
  unitPrice: number;
  quantity: number;
  flavors: string[];
  selectedOptions: string[];
}

export interface CustomerVoucher {
  voucher_id: number;
  user_id: number;
  voucher_code: string;
  points_cost: number;
  discount_value: number;
  status: 'available' | 'used';
  order_id?: number | null;
  claimed_at?: string;
  used_at?: string | null;
}

export interface LoyaltySummary {
  user_id: number;
  points_balance: number;
  pending_points: number;
  vouchers: CustomerVoucher[];
}

export interface KitchenOrder {
  order_id: number;
  user_id: number;
  subtotal_amount: number | string;
  discount_amount: number | string;
  total_amount: number | string;
  voucher_id?: number | null;
  voucher_code?: string | null;
  points_earned: number;
  points_awarded: number;
  status: string;
  is_archived: number;
  qr_code_hash: string;
  qr_code?: string;
  receipt_code?: string;
  qr_scanned: number;
  qr_scanned_at?: string | null;
  payment_method?: string;
  created_at?: string;
  items: {
    product_id: number;
    name: string;
    quantity: number;
    unit_price: number | string;
    selected_options?: string[];
  }[];
}

export interface KitchenReservation {
  reservation_id: number;
  user_id: number;
  full_name: string;
  phone: string;
  reservation_date: string;
  reservation_time: string;
  guests: number;
  notes?: string | null;
  status: 'Pending' | 'Accepted' | 'Rejected' | 'Cancelled';
  is_archived: number;
}

@Injectable({ providedIn: 'root' })
export class KitchenService {
  private readonly http = inject(HttpClient);
  private readonly apiBaseUrl = API_BASE_URL;

  readonly currentUser = signal<KitchenUser | null>(this.readStoredUser());
  readonly products = signal<KitchenProduct[]>([]);
  readonly activeCart = signal<CartItem[]>([]);
  readonly orders = signal<KitchenOrder[]>([]);
  readonly reservations = signal<KitchenReservation[]>([]);
  readonly vouchers = signal<CustomerVoucher[]>([]);
  readonly userPointsBalance = signal<number>(0);
  readonly pendingPoints = signal<number>(0);
  readonly selectedVoucherId = signal<number | null>(null);
  readonly paymentMethod = signal<string>('Cash');
  readonly latestReceiptOrder = signal<KitchenOrder | null>(null);

  readonly isGuest = computed(() => {
    const user = this.currentUser();
    return !user || user.role === 'guest';
  });

  readonly isStaffOrAdmin = computed(() => {
    const role = (this.currentUser()?.role || '').toLowerCase();
    return role === 'cashier' || role === 'owner' || role === 'admin';
  });

  readonly categories = computed(() => {
    const set = new Set<string>();
    for (const p of this.products()) {
      if (p.category_name) set.add(p.category_name);
    }
    return ['All', ...Array.from(set)];
  });

  readonly cartTotals = computed(() => {
    const items = this.activeCart();
    const subtotal = items.reduce(
      (sum, item) => sum + this.toNum(item.unitPrice ?? item.price) * this.toNum(item.quantity),
      0
    );
    const chosenId = this.selectedVoucherId();
    const chosenVoucher = chosenId
      ? this.vouchers().find(v => v.voucher_id === chosenId && v.status === 'available')
      : undefined;
    const discount = chosenVoucher
      ? Math.min(subtotal, this.toNum(chosenVoucher.discount_value))
      : 0;
    const finalTotal = Math.max(0, Number((subtotal - discount).toFixed(2)));
    const estimatedPoints = finalTotal < 100 ? 0 : Math.floor(finalTotal / 100) * 10;

    return {
      subtotal: Number(subtotal.toFixed(2)),
      discount: Number(discount.toFixed(2)),
      finalTotal,
      estimatedPoints,
      voucher: chosenVoucher ?? null
    };
  });

  constructor() {
    const user = this.currentUser();
    if (user && user.role !== 'guest') {
      this.userPointsBalance.set(this.toNum(user.points_balance));
      void this.refreshLoyalty();
    }
  }

  toNum(val: unknown): number {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }

  private readStoredUser(): KitchenUser | null {
    try {
      const raw = localStorage.getItem('mhk_user');
      return raw ? (JSON.parse(raw) as KitchenUser) : null;
    } catch {
      return null;
    }
  }

  setSessionUser(user: KitchenUser | null): void {
    this.currentUser.set(user);
    if (user && user.role !== 'guest') {
      localStorage.setItem('mhk_user', JSON.stringify(user));
      this.userPointsBalance.set(this.toNum(user.points_balance));
    } else {
      localStorage.removeItem('mhk_user');
      this.userPointsBalance.set(0);
      this.pendingPoints.set(0);
      this.vouchers.set([]);
      this.selectedVoucherId.set(null);
    }
  }

  continueAsGuest(): void {
    this.setSessionUser({
      id: 0,
      user_id: 0,
      username: 'Guest',
      role: 'guest',
      points_balance: 0
    });
  }

  private normalizeOptions(row: RawProductRow): string[] {
    if (Array.isArray(row.options)) {
      return row.options.map(String).map(s => s.trim()).filter(Boolean);
    }
    const raw = row.options_json;
    if (Array.isArray(raw)) {
      return raw.map(String).map(s => s.trim()).filter(Boolean);
    }
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map(String).map(s => s.trim()).filter(Boolean);
        }
      } catch {
        return raw.split(',').map(s => s.trim()).filter(Boolean);
      }
    }
    return [];
  }

  private mapProduct(row: RawProductRow): KitchenProduct {
    const pid = this.toNum(row.product_id ?? row.id);
    const limit = Math.max(1, this.toNum(row.option_limit ?? row.optionLimit) || 1);
    const cat = row.category_name || row.category || 'Main Dish';
    const descText = row.description || row.desc || '';
    const opts = this.normalizeOptions(row);
    const rawAvail = row.is_available ?? row.isAvailable;
    const avail = rawAvail === true || rawAvail === 1;
    const unitPrice = this.toNum(row.price);

    return {
      id: pid,
      product_id: pid,
      sku: row.sku || `MHK-${pid}`,
      name: row.name,
      category_name: cat,
      categoryName: cat,
      description: descText,
      desc: descText,
      price: unitPrice,
      stock_quantity: this.toNum(row.stock_quantity ?? 50),
      is_available: avail,
      isAvailable: avail,
      options: opts,
      hasOptions: opts.length > 0,
      option_limit: limit,
      optionLimit: limit
    };
  }

  async loadProducts(): Promise<void> {
    const rows = await firstValueFrom(
      this.http.get<RawProductRow[]>(`${this.apiBaseUrl}/api/products`)
    );
    this.products.set((rows || []).map(r => this.mapProduct(r)));
  }

  async login(identifier: string, password: string): Promise<KitchenUser> {
    const res = await firstValueFrom(
      this.http.post<{ message: string; user: KitchenUser }>(`${this.apiBaseUrl}/api/login`, {
        identifier,
        password
      })
    );
    const u = { ...res.user, id: res.user.user_id ?? res.user.id };
    this.setSessionUser(u);
    await this.refreshLoyalty();
    return u;
  }

  async register(
    email: string,
    username: string,
    password: string,
    confirmPassword: string
  ): Promise<KitchenUser> {
    const res = await firstValueFrom(
      this.http.post<{ message: string; user: KitchenUser }>(`${this.apiBaseUrl}/api/register`, {
        email,
        username,
        password,
        confirmPassword
      })
    );
    const u = { ...res.user, id: res.user.user_id ?? res.user.id };
    this.setSessionUser(u);
    await this.refreshLoyalty();
    return u;
  }

  logout(): void {
    this.setSessionUser(null);
    this.orders.set([]);
    this.reservations.set([]);
    this.latestReceiptOrder.set(null);
  }

  async refreshLoyalty(): Promise<void> {
    const user = this.currentUser();
    if (!user || user.role === 'guest' || !user.user_id) return;
    const summary = await firstValueFrom(
      this.http.get<LoyaltySummary>(
        `${this.apiBaseUrl}/api/users/${encodeURIComponent(String(user.user_id))}/loyalty`
      )
    );
    this.userPointsBalance.set(this.toNum(summary.points_balance));
    this.pendingPoints.set(this.toNum(summary.pending_points));
    this.vouchers.set(summary.vouchers || []);
  }

  async claimVoucher(pointsCost: 50 | 100 | 180): Promise<CustomerVoucher> {
    const user = this.currentUser();
    if (!user || user.role === 'guest' || !user.user_id) {
      throw new Error('Sign in to a customer account to claim vouchers.');
    }
    const res = await firstValueFrom(
      this.http.post<{ message: string; points_balance: number; voucher: CustomerVoucher }>(
        `${this.apiBaseUrl}/api/vouchers/claim`,
        { user_id: user.user_id, points_cost: pointsCost }
      )
    );
    this.userPointsBalance.set(this.toNum(res.points_balance));
    await this.refreshLoyalty();
    return res.voucher;
  }

  addToCart(product: KitchenProduct, selectedOptions: string[], quantity: number): void {
    const cleanOpts = [...selectedOptions].map(s => s.trim()).filter(Boolean).sort();
    const cartItemId = `${product.product_id}::${cleanOpts.join('|')}`;
    const qty = Math.max(1, this.toNum(quantity));
    const unitPrice = this.toNum(product.price);
    const current = [...this.activeCart()];
    const existing = current.find(c => c.cartItemId === cartItemId);

    if (existing) {
      existing.quantity += qty;
    } else {
      current.push({
        cartItemId,
        product_id: product.product_id,
        name: product.name,
        price: unitPrice,
        unitPrice,
        quantity: qty,
        flavors: cleanOpts,
        selectedOptions: cleanOpts
      });
    }
    this.activeCart.set(current);
  }

  updateCartQty(cartItemId: string, delta: number): void {
    const next = this.activeCart()
      .map(item =>
        item.cartItemId === cartItemId ? { ...item, quantity: item.quantity + delta } : item
      )
      .filter(item => item.quantity > 0);
    this.activeCart.set(next);
  }

  removeFromCart(cartItemId: string): void {
    this.activeCart.set(this.activeCart().filter(item => item.cartItemId !== cartItemId));
  }

  clearCart(): void {
    this.activeCart.set([]);
    this.selectedVoucherId.set(null);
  }

  async placeOrder(): Promise<KitchenOrder> {
    const user = this.currentUser();
    if (!user || user.role === 'guest' || !user.user_id) {
      throw new Error('Please sign in to place an order.');
    }
    const items = this.activeCart();
    if (items.length === 0) {
      throw new Error('Your cart is empty.');
    }

    const totals = this.cartTotals();
    const created = await firstValueFrom(
      this.http.post<KitchenOrder>(`${this.apiBaseUrl}/api/orders`, {
        user_id: user.user_id,
        subtotal_amount: totals.subtotal,
        discount_amount: totals.discount,
        total_amount: totals.finalTotal,
        voucher_id: totals.voucher?.voucher_id ?? null,
        voucher_code: totals.voucher?.voucher_code ?? null,
        payment_method: this.paymentMethod(),
        items: items.map(i => ({
          product_id: i.product_id,
          name: i.name,
          quantity: i.quantity,
          unit_price: i.unitPrice ?? i.price,
          selected_options: i.selectedOptions ?? i.flavors ?? []
        }))
      })
    );

    const hydrated: KitchenOrder = {
      ...created,
      qr_code: created.qr_code || created.qr_code_hash,
      receipt_code: created.receipt_code || created.qr_code_hash
    };

    this.clearCart();
    this.latestReceiptOrder.set(hydrated);
    await Promise.all([this.loadOrders(), this.refreshLoyalty()]);
    return hydrated;
  }

  async loadOrders(): Promise<void> {
    const user = this.currentUser();
    if (!user || user.role === 'guest') {
      this.orders.set([]);
      return;
    }
    let params = new HttpParams();
    if (this.isStaffOrAdmin()) {
      params = params.set('role', user.role).set('include_archived', '1');
    } else {
      params = params.set('user_id', String(user.user_id)).set('role', user.role);
    }
    const list = await firstValueFrom(
      this.http.get<KitchenOrder[]>(`${this.apiBaseUrl}/api/orders`, { params })
    );
    this.orders.set(
      (list || []).map(o => ({
        ...o,
        qr_code: o.qr_code || o.qr_code_hash,
        receipt_code: o.receipt_code || o.qr_code_hash
      }))
    );
  }

  async scanOrderQr(orderId: number): Promise<void> {
    await firstValueFrom(
      this.http.patch<KitchenOrder>(`${this.apiBaseUrl}/api/orders/${orderId}/scan`, {})
    );
    await this.loadOrders();
  }

  async archiveOrder(orderId: number, isArchived = true): Promise<void> {
    await firstValueFrom(
      this.http.patch<KitchenOrder>(`${this.apiBaseUrl}/api/orders/${orderId}/archive`, {
        is_archived: isArchived ? 1 : 0
      })
    );
    await Promise.all([this.loadOrders(), this.refreshLoyalty()]);
  }

  async deleteOrder(orderId: number): Promise<void> {
    await firstValueFrom(this.http.delete<void>(`${this.apiBaseUrl}/api/orders/${orderId}`));
    await Promise.all([this.loadOrders(), this.refreshLoyalty()]);
  }

  async loadReservations(): Promise<void> {
    const user = this.currentUser();
    if (!user || user.role === 'guest') {
      this.reservations.set([]);
      return;
    }
    let params = new HttpParams();
    if (this.isStaffOrAdmin()) {
      params = params.set('role', user.role).set('include_archived', '1');
    } else {
      params = params.set('user_id', String(user.user_id)).set('role', user.role);
    }
    const list = await firstValueFrom(
      this.http.get<KitchenReservation[]>(`${this.apiBaseUrl}/api/reservations`, { params })
    );
    this.reservations.set(list || []);
  }

  async createReservation(payload: {
    full_name: string;
    phone: string;
    reservation_date: string;
    reservation_time: string;
    guests: number;
    notes?: string;
  }): Promise<KitchenReservation> {
    const user = this.currentUser();
    if (!user || user.role === 'guest' || !user.user_id) {
      throw new Error('Please sign in to book a reservation.');
    }
    const res = await firstValueFrom(
      this.http.post<{ message: string; reservation: KitchenReservation }>(
        `${this.apiBaseUrl}/api/reservations`,
        {
          user_id: user.user_id,
          ...payload,
          guests: this.toNum(payload.guests)
        }
      )
    );
    await this.loadReservations();
    return res.reservation;
  }

  async updateReservationStatus(
    reservationId: number,
    status: KitchenReservation['status']
  ): Promise<void> {
    await firstValueFrom(
      this.http.patch<KitchenReservation>(
        `${this.apiBaseUrl}/api/reservations/${reservationId}/status`,
        { status }
      )
    );
    await this.loadReservations();
  }

  async toggleProductAvailability(product: KitchenProduct): Promise<void> {
    const next = !product.is_available;
    await firstValueFrom(
      this.http.patch<void>(`${this.apiBaseUrl}/api/products/${product.product_id}/availability`, {
        is_available: next ? 1 : 0
      })
    );
    await this.loadProducts();
  }

  async createProduct(payload: {
    name: string;
    category_name: string;
    price: number;
    description?: string;
    options?: string[];
    option_limit?: number;
  }): Promise<void> {
    await firstValueFrom(
      this.http.post<RawProductRow>(`${this.apiBaseUrl}/api/products`, {
        ...payload,
        price: this.toNum(payload.price),
        is_available: 1
      })
    );
    await this.loadProducts();
  }

  async deleteProduct(productId: number): Promise<void> {
    await firstValueFrom(this.http.delete<void>(`${this.apiBaseUrl}/api/products/${productId}`));
    await this.loadProducts();
  }
}