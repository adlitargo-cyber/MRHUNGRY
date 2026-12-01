import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import QRCode from 'qrcode';
import { API_BASE_URL } from './api-config';

export interface AuthUser {
  id?: number;
  user_id?: number;
  username: string;
  email?: string;
  role?: string;
  points_balance?: number;
  must_change_password?: number | boolean;
  isGuest?: boolean;
}

export interface MenuItem {
  id: number;
  sku: string;
  name: string;
  categoryName: string;
  price: number;
  desc: string;
  isAvailable: boolean;
  options: string[];
  optionLimit: number;
  hasOptions: boolean;
  imageUrl?: string;
}

export interface CartLineItem {
  cartItemId: number;
  id: number;
  name: string;
  price: number;
  flavors: string[];
  flavorsKey: string;
  quantity: number;
  notes: string;
}

export interface UserVoucher {
  voucher_id: number;
  voucher_code: string;
  discount_value: number;
  points_cost: number;
  status: string;
  order_id?: number | null;
}

export interface OrderItemSnapshot {
  id?: number;
  name: string;
  price?: number;
  flavors?: string[];
  quantity: number;
}

export interface KitchenOrder {
  order_id: number;
  user_id?: number;
  username?: string;
  total_amount: number | string;
  discount_amount?: number | string;
  voucher_code?: string;
  status?: string;
  payment_method?: string;
  payment_status?: string;
  xendit_invoice_id?: string;
  qr_code_hash?: string;
  qr_scanned?: number | boolean;
  is_archived?: number | boolean;
  points_earned?: number;
  points_awarded?: number | boolean;
  order_date?: string;
  created_at?: string;
  items?: OrderItemSnapshot[];
}

export interface KitchenReservation {
  reservation_id: number;
  user_id: number;
  username?: string;
  full_name: string;
  phone: string;
  reservation_date: string;
  reservation_time: string;
  guests: number;
  notes?: string;
  status: string;
  is_archived?: number | boolean;
}

export interface VoucherTier {
  points: number;
  discount: number;
  label: string;
}

export interface PointsActivityEntry {
  id: string;
  title: string;
  subtitle: string;
  pointsDeltaLabel: string;
  badgeType: 'earned' | 'voucher';
  timestampLabel: string;
}

export interface AdminAuditLogEntry {
  audit_id: number;
  actor_user_id: number;
  actor_username: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  description: string;
  created_at: string;
  previous_hash: string;
  entry_hash: string;
}

export type PaymentSelection = 'Cash' | 'Online';

declare global {
  interface Window {
    QRCode?: {
      toCanvas: (
        canvas: HTMLCanvasElement,
        text: string,
        options?: { width?: number; margin?: number }
      ) => Promise<void>;
    };
    jsQR?: (
      data: Uint8ClampedArray,
      width: number,
      height: number
    ) => { data?: string } | null;
  }
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: '../styles.css'
})
export class App implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  public readonly apiBaseUrl = API_BASE_URL;
  private customerDataRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private customerPointsRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private refreshingReceiptPaymentStatus = false;
  private refreshingCustomerOrders = false;
  private refreshingCustomerReservations = false;

  public readonly voucherTiers: VoucherTier[] = [
    { points: 50, discount: 100, label: '₱100 Food Voucher' },
    { points: 100, discount: 200, label: '₱200 Food Voucher' },
    { points: 180, discount: 300, label: '₱300 Food Voucher' }
  ];

  private readonly preferredCategoryOrder = [
    'Pasta',
    'Chicken Wings',
    'Rice Meals',
    'Combo Meals',
    'Salad',
    'Snacks',
    'Tacos',
    'Quesadilla',
    'Student Meals',
    'Add-Ons'
  ];

  private readonly dishSpecificImages: Record<string, string> = {
    'classic italian spaghetti': 'https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9?auto=format&fit=crop&w=800&q=80',
    'cheesy baked spaghetti': 'https://images.unsplash.com/photo-1551183053-bf91a1d81141?auto=format&fit=crop&w=800&q=80',
    'creamy carbonara': 'https://images.unsplash.com/photo-1612874742237-6526221588e3?auto=format&fit=crop&w=800&q=80',
    'creamy tuna pesto': 'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?auto=format&fit=crop&w=800&q=80',
    'classic grilled liempo plate': 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=800&q=80',
    'signature grilled chicken plate': 'https://images.unsplash.com/photo-1598103442097-8b74394b95c6?auto=format&fit=crop&w=800&q=80',
    'tonkatsu meal': 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=800&q=80',
    'creamy beef and mushroom plate': 'https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=800&q=80',
    'cw 4 pcs with fries': 'https://images.unsplash.com/photo-1567620832903-9fc6debc209f?auto=format&fit=crop&w=800&q=80',
    'cw solo 4pcs (1 flavor)': 'https://images.unsplash.com/photo-1567620832903-9fc6debc209f?auto=format&fit=crop&w=800&q=80',
    'cw barkada 8pcs (3 flavors)': 'https://images.unsplash.com/photo-1567620832903-9fc6debc209f?auto=format&fit=crop&w=800&q=80',
    'cw family 12pcs (3 flavors)': 'https://images.unsplash.com/photo-1567620832903-9fc6debc209f?auto=format&fit=crop&w=800&q=80',
    'spam and egg with rice': 'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=800&q=80',
    'longganisa with egg': 'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=800&q=80',
    'rice': 'https://images.unsplash.com/photo-1516684732162-798a0062be99?auto=format&fit=crop&w=800&q=80',
    'fried egg': 'https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=800&q=80',
    'cheese': 'https://images.unsplash.com/photo-1486297678162-eb2a19b0a32d?auto=format&fit=crop&w=800&q=80',
    'coke': 'https://images.unsplash.com/photo-1554866585-cd94860890b7?auto=format&fit=crop&w=800&q=80',
    'coca cola': 'https://images.unsplash.com/photo-1554866585-cd94860890b7?auto=format&fit=crop&w=800&q=80',
    'coca-cola': 'https://images.unsplash.com/photo-1554866585-cd94860890b7?auto=format&fit=crop&w=800&q=80',
    'garlic bread': 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80',
    'hungarian sausage with rice': 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=800&q=80',
    'hungarian sausage with egg': 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=800&q=80',
    'japanese sausage with rice': 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=800&q=80',
    'japanese sausage with egg': 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=800&q=80',
    'nachos overload': 'https://images.unsplash.com/photo-1513456852971-30c0b8199d4d?auto=format&fit=crop&w=800&q=80'
  };

  private readonly keywordFoodImages: Array<{ keywords: string[]; url: string }> = [
    {
      keywords: ['tonkatsu'],
      url: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['beef', 'mushroom'],
      url: 'https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['beef'],
      url: 'https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['cheesy', 'baked', 'spaghetti'],
      url: 'https://images.unsplash.com/photo-1551183053-bf91a1d81141?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['italian', 'spaghetti'],
      url: 'https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['spaghetti'],
      url: 'https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['carbonara'],
      url: 'https://images.unsplash.com/photo-1612874742237-6526221588e3?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['tuna', 'pesto'],
      url: 'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['pesto'],
      url: 'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['liempo'],
      url: 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['sausage'],
      url: 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['longganisa'],
      url: 'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['spam'],
      url: 'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['garlic', 'bread'],
      url: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['bread'],
      url: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['egg'],
      url: 'https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['cheese'],
      url: 'https://images.unsplash.com/photo-1486297678162-eb2a19b0a32d?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['coke', 'cola'],
      url: 'https://images.unsplash.com/photo-1554866585-cd94860890b7?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['fries', 'potato'],
      url: 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['cw'],
      url: 'https://images.unsplash.com/photo-1567620832903-9fc6debc209f?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['wings', 'wing', 'chicken'],
      url: 'https://images.unsplash.com/photo-1567620832903-9fc6debc209f?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['pasta'],
      url: 'https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['taco', 'tacos'],
      url: 'https://images.unsplash.com/photo-1565299585323-38d6b0865b47?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['quesadilla'],
      url: 'https://images.unsplash.com/photo-1599974579688-8dbdd335c77f?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['salad'],
      url: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['rice'],
      url: 'https://images.unsplash.com/photo-1516684732162-798a0062be99?auto=format&fit=crop&w=800&q=80'
    },
    {
      keywords: ['nachos'],
      url: 'https://images.unsplash.com/photo-1513456852971-30c0b8199d4d?auto=format&fit=crop&w=800&q=80'
    }
  ];

  // Top-level screen routing: 'auth' | 'website' | 'staff-admin' | 'ordering'
  public readonly activeScreen = signal<
    'auth' | 'website' | 'staff-admin' | 'ordering' | 'staff-password-required' | 'staff-password-change'
  >('auth');
  public readonly deviceMode = signal<'phone' | 'laptop' | null>(null);
  private readonly pendingPaymentDeviceStorageKey = 'mrHungryPendingPaymentDeviceMode';
  public readonly authFormMode = signal<'choice' | 'login' | 'signup' | 'staff-signup'>('choice');
  public readonly websitePage = signal<'home' | 'menus' | 'contact' | 'reservations' | 'orders' | 'points'>('home');
  public readonly staffSection = signal<'menu' | 'reservations' | 'archived-orders'>('menu');
  public readonly adminSection = signal<'menu' | 'reservations' | 'archived-orders' | 'add' | 'audit-log'>('menu');
  public readonly adminAuditLog = signal<AdminAuditLogEntry[]>([]);
  public readonly adminAuditLogTotalEntries = signal(0);
  public readonly adminAuditLogChainValid = signal<boolean | null>(null);
  public readonly adminAuditLogLoading = signal(false);
  public readonly adminAuditLogError = signal<string | null>(null);
  public readonly pendingDeleteProduct = signal<MenuItem | null>(null);
  public readonly deletingAdminProductId = signal<number | null>(null);

  // Auth inputs & visibility toggles
  public loginIdentifier = '';
  public loginPassword = '';
  public showLoginPassword = false;
  private pendingStaffCurrentPassword = '';
  public staffNewPassword = '';
  public staffConfirmPassword = '';

  public signupEmail = '';
  public signupUsername = '';
  public signupPassword = '';
  public signupConfirmPassword = '';
  public showSignupPassword = false;
  public showSignupConfirmPassword = false;

  // Restricted Cashier / Admin Signup Form Fields (System-Generated Password + Access Code)
  public staffSignupEmail = '';
  public staffSignupUsername = '';
  public staffSignupRole: 'cashier' | 'admin' = 'cashier';
  public staffAccessCode = '';
  public readonly generatedStaffPassword = signal<string | null>(null);
  public readonly creatingStaffAccount = signal<boolean>(false);

  // User & loyalty state
  public readonly currentUser = signal<AuthUser | null>(null);
  public readonly userPointsBalance = signal<number>(0);
  public readonly userVouchers = signal<UserVoucher[]>([]);
  public readonly selectedCartVoucherId = signal<number | null>(null);
  public readonly pendingClaimTier = signal<VoucherTier | null>(null);
  public readonly pointsActivityFilter = signal<'all' | 'earned' | 'vouchers'>('all');

  // Menu & filter state
  public readonly categories = signal<string[]>(['All']);
  public readonly orderCategories = computed(() => [
    'All',
    'Best Sellers',
    ...this.categories().filter(category => category !== 'All' && category !== 'Best Sellers')
  ]);
  private readonly bestSellerProductNames = new Set([
    'creamycarbonara',
    'cwsolo4pcs1flavor',
    'classicgrilledliempoplate',
    'tonkatsumeal',
    'frenchfriesoverload',
    'nachosoverload',
    'mrhungrysupremequesadilla',
    'chickenpopperswithrice'
  ]);
  public readonly menuItems = signal<MenuItem[]>([]);
  public readonly selectedCategory = signal<string>('All');
  public readonly staffSelectedCategory = signal<string>('All');
  public readonly adminSelectedCategory = signal<string>('All');
  public readonly searchQuery = signal<string>('');

  // Cart & modifier modal state
  public readonly activeCart = signal<CartLineItem[]>([]);
  public readonly activeModalItem = signal<MenuItem | null>(null);
  public readonly selectedModalFlavors = signal<string[]>([]);
  public readonly modalQty = signal<number>(1);
  public readonly mobileCartOpen = signal<boolean>(false);

  // Checkout / Receipt / Xendit modal state
  public readonly checkoutModalOpen = signal<boolean>(false);
  public readonly checkoutIsHistoryPreview = signal<boolean>(false);
  public readonly selectedPaymentMethod = signal<PaymentSelection>('Cash');
  public readonly submittingOrder = signal<boolean>(false);
  public readonly orderSubmittedAndSaved = signal<boolean>(false);
  public readonly isRestoringXenditReceipt = signal<boolean>(false);
  public readonly receiptDateText = signal<string>('--/--/----');
  public readonly receiptOrderIdText = signal<string>('----');
  public readonly receiptOrderCodeText = signal<string>('MHK ---');
  public readonly receiptTotalAmount = signal<number>(0);
  public readonly receiptDiscountAmount = signal<number>(0);
  public readonly receiptVoucherLabel = signal<string>('');
  public readonly receiptPointsNote = signal<string>('+0 PTS upon completion');
  public readonly receiptItems = signal<OrderItemSnapshot[]>([]);
  public readonly receiptQrScanned = signal<boolean>(false);
  public readonly receiptQrDataUrl = signal<string>('');
  public readonly receiptPaymentMethodText = signal<string>('Cash');
  public readonly receiptPaymentStatus = signal<'Paid' | 'Pending' | 'Failed'>('Pending');
  public readonly receiptXenditInvoiceId = signal<string>('');

  // Customer reservations & orders
  public readonly customerReservations = signal<KitchenReservation[]>([]);
  public readonly customerOrders = signal<KitchenOrder[]>([]);
  public readonly reservationModalOpen = signal<boolean>(false);
  public resFullName = '';
  public resPhone = '';
  public resDate = '';
  public readonly reservationHours = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));
  public readonly reservationMinutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));
  public resTimeHour = '';
  public resTimeMinute = '00';
  public resTimePeriod: 'AM' | 'PM' = 'AM';
  public resGuests = '2';
  public resNotes = '';

  // Staff / Admin state
  public readonly staffReservations = signal<KitchenReservation[]>([]);
  public readonly archivedOrders = signal<KitchenOrder[]>([]);
  public readonly showArchivedReservations = signal<boolean>(false);
  public manualOrderCode = '';
  public readonly matchedOrder = signal<KitchenOrder | null>(null);
  public readonly qrCameraActive = signal<boolean>(false);
  public readonly qrCameraStatus = signal<string>('Point camera at QR code...');

  // Admin add dish form
  public adminNewName = '';
  public adminNewCategory = 'Pasta';
  public adminNewPrice = '';
  public adminNewOptions = '';
  public adminNewOptionLimit = '1';
  public adminNewDesc = '';
  public readonly adminNewImageData = signal<string | null>(null);
  public readonly adminEditPrices = signal<Record<number, string>>({});
  public readonly adminEditLimits = signal<Record<number, string>>({});
  public readonly adminEditOptions = signal<Record<number, string>>({});

  // Logout & Toast
  public readonly logoutModalOpen = signal<boolean>(false);
  public readonly toastMessage = signal<string | null>(null);
  public readonly toastType = signal<'success' | 'warning' | 'info'>('info');

  private toastTimer?: ReturnType<typeof setTimeout>;
  private qrCameraStream: MediaStream | null = null;
  private qrCameraRafId: number | null = null;

  public readonly isGuest = computed(() => {
    const user = this.currentUser();
    return Boolean(user && (user.isGuest || String(user.role || '').toLowerCase() === 'guest'));
  });

  public readonly authenticatedUserId = computed<number | null>(() => {
    const user = this.currentUser();
    if (!user || this.isGuest()) return null;
    const rawId = user.id ?? user.user_id;
    const numId = Number(rawId);
    return Number.isInteger(numId) && numId > 0 ? numId : null;
  });

  public readonly roleLower = computed(() =>
    String(this.currentUser()?.role || '').toLowerCase()
  );

  public readonly isStaffRole = computed(() => this.roleLower() === 'cashier');

  public readonly isAdminRole = computed(() => {
    const r = this.roleLower();
    return r === 'admin' || r === 'owner';
  });

  public readonly auditActorUserId = computed(() =>
    this.isAdminRole() ? this.authenticatedUserId() : null
  );

  public readonly availableVouchers = computed(() =>
    this.userVouchers().filter(v => String(v.status).toLowerCase() === 'available')
  );

  public readonly nextVoucherTier = computed(() => {
    const pts = this.userPointsBalance();
    return this.voucherTiers.find(t => pts < t.points) ?? null;
  });

  public readonly nextTierProgressPercent = computed(() => {
    const pts = this.userPointsBalance();
    const next = this.nextVoucherTier();
    if (!next) return 100;

    const tiersBelow = this.voucherTiers.filter(t => t.points <= pts);
    const floorPts = tiersBelow.length > 0 ? tiersBelow[tiersBelow.length - 1].points : 0;
    const span = Math.max(1, next.points - floorPts);
    return Math.max(0, Math.min(100, Math.round(((pts - floorPts) / span) * 100)));
  });

  public readonly pointsToNextVoucher = computed(() => {
    const next = this.nextVoucherTier();
    if (!next) return 0;
    return Math.max(0, next.points - this.userPointsBalance());
  });

  public readonly estimatedSpendForNextVoucher = computed(() => {
    return this.pointsToNextVoucher() * 10;
  });

  public readonly memberTierInfo = computed(() => {
    const pts = this.userPointsBalance();
    if (pts >= 180) {
      return {
        name: 'Kitchen VIP',
        badge: '180+ PTS',
        perk: 'Top tier unlocked — all voucher tiers ready to claim'
      };
    }
    if (pts >= 50) {
      return {
        name: 'Flavor Regular',
        badge: '50+ PTS',
        perk: '₱100 & ₱200 vouchers unlocked — keep earning toward ₱300 off'
      };
    }
    return {
      name: 'Hungry Starter',
      badge: '0–49 PTS',
      perk: 'Reach 50 PTS (₱400 more spend at 10 PTS / ₱100) for your ₱100 voucher'
    };
  });

  public readonly pointsActivityFeed = computed<PointsActivityEntry[]>(() => {
    const entries: PointsActivityEntry[] = [];

    for (const o of this.customerOrders()) {
      const earned = this.toNum(o.points_earned);
      if (earned > 0 || o.points_awarded) {
        const credited = Boolean(o.points_awarded);
        entries.push({
          id: `ord-${o.order_id}`,
          title: `Order #${o.order_id} (${o.qr_code_hash || 'Receipt'})`,
          subtitle: credited
            ? `Credited on ₱${this.toNum(o.total_amount).toFixed(2)}`
            : `Pending staff archive verification on ₱${this.toNum(o.total_amount).toFixed(2)}`,
          pointsDeltaLabel: `+${earned} PTS`,
          badgeType: 'earned',
          timestampLabel: this.formatOrderDate(o)
        });
      }
    }

    const orderedVouchers = [...this.userVouchers()].sort(
      (a, b) => a.voucher_id - b.voucher_id
    );
    orderedVouchers.forEach((v, index) => {
      entries.push({
        id: `vch-${v.voucher_id}`,
        title: `Voucher ${index + 1} (₱${this.toNum(v.discount_value).toFixed(2)} OFF)`,
        subtitle: `Status: ${v.status}`,
        pointsDeltaLabel: `-${this.toNum(v.points_cost)} PTS`,
        badgeType: 'voucher',
        timestampLabel: v.status
      });
    });

    const filter = this.pointsActivityFilter();
    if (filter === 'all') return entries;
    const badgeFilter = filter === 'vouchers' ? 'voucher' : 'earned';
    return entries.filter(e => e.badgeType === badgeFilter);
  });

  public readonly cartCount = computed(() =>
    this.activeCart().reduce((sum, item) => sum + Number(item.quantity || 0), 0)
  );

  public readonly cartTotals = computed(() => {
    const subtotal = this.activeCart().reduce(
      (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0),
      0
    );
    const chosenId = this.selectedCartVoucherId();
    const selectedVoucher = chosenId
      ? this.availableVouchers().find(v => Number(v.voucher_id) === Number(chosenId)) || null
      : null;
    const discount = selectedVoucher
      ? Math.min(subtotal, Number(selectedVoucher.discount_value || 0))
      : 0;
    const finalTotal = Math.max(0, Number((subtotal - discount).toFixed(2)));
    const estPoints = this.calculateEarnedPoints(finalTotal);
    return { subtotal, selectedVoucher, discount, finalTotal, estPoints };
  });

  public readonly filteredMenu = computed(() => {
    const cat = this.selectedCategory();
    const q = this.searchQuery().trim().toLowerCase();
    return this.menuItems().filter(item => {
      const matchesCat =
        !cat ||
        cat === 'All' ||
        (cat === 'Best Sellers' ? this.isBestSeller(item) : item.categoryName === cat);
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  });

  public readonly staffFilteredMenu = computed(() => {
    const cat = this.staffSelectedCategory();
    return !cat || cat === 'All'
      ? this.menuItems()
      : this.menuItems().filter(item => item.categoryName === cat);
  });

  public readonly adminFilteredMenu = computed(() => {
    const cat = this.adminSelectedCategory();
    return !cat || cat === 'All'
      ? this.menuItems()
      : this.menuItems().filter(item => item.categoryName === cat);
  });

  public readonly pendingReservationsCount = computed(() =>
    this.staffReservations().filter(r => r.status === 'Pending' && !r.is_archived).length
  );

  public async ngOnInit(): Promise<void> {
    this.resDate = this.getLocalDateInputValue();
    const url = new URL(window.location.href);
    const isXenditReturn = ['xendit_status', 'xendit_refno', 'xendit_code']
      .some(key => url.searchParams.has(key));
    const pendingPaymentDevice = sessionStorage.getItem(this.pendingPaymentDeviceStorageKey);
    sessionStorage.removeItem(this.pendingPaymentDeviceStorageKey);

    if (isXenditReturn) {
      if (pendingPaymentDevice === 'phone' || pendingPaymentDevice === 'laptop') {
        this.deviceMode.set(pendingPaymentDevice);
      }
      this.isRestoringXenditReceipt.set(true);
      this.activeScreen.set('ordering');
      try {
        await this.checkExistingUserSession();
        await this.checkXenditReturnOnInit();
      } finally {
        this.isRestoringXenditReceipt.set(false);
      }
      await this.loadProductsFromAPI();
    } else {
      await this.loadProductsFromAPI();
      await this.checkExistingUserSession();
    }

    this.customerDataRefreshTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (this.checkoutModalOpen() && this.orderSubmittedAndSaved()) {
        void this.refreshOpenReceiptPaymentStatus();
      }
      if (this.activeScreen() !== 'website') return;
      if (this.websitePage() === 'orders') {
        void this.refreshCustomerOrders(false);
      } else if (this.websitePage() === 'reservations') {
        void this.refreshCustomerReservations(false);
      }
    }, 3000);
    this.customerPointsRefreshTimer = setInterval(() => {
      if (
        document.visibilityState !== 'visible' ||
        this.activeScreen() !== 'website' ||
        this.isGuest()
      ) {
        return;
      }
      void this.loadUserPointsAndVouchers();
    }, 10000);
  }

  public ngOnDestroy(): void {
    this.stopQrCameraScanner();
    document.body.classList.remove('mh-checkout-modal-open');
    if (this.customerDataRefreshTimer) {
      clearInterval(this.customerDataRefreshTimer);
    }
    if (this.customerPointsRefreshTimer) {
      clearInterval(this.customerPointsRefreshTimer);
    }
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
  }

  private getKeywordFoodImage(itemName: string): string {
    const nameLower = String(itemName || '').toLowerCase().trim();
    if (!nameLower) return '';

    for (const entry of this.keywordFoodImages) {
      if (entry.keywords.every(kw => nameLower.includes(kw))) {
        return entry.url;
      }
    }

    for (const entry of this.keywordFoodImages) {
      if (entry.keywords.some(kw => nameLower.includes(kw))) {
        return entry.url;
      }
    }

    return '';
  }

  public getMenuItemImage(item: MenuItem): string {
    if (item.imageUrl && item.imageUrl.trim()) {
      const imageUrl = item.imageUrl.trim();
      if (/^(https?:|data:)/i.test(imageUrl)) return imageUrl;
      return `${this.apiBaseUrl}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
    }

    const nameLower = String(item.name || '').toLowerCase().trim();
    if (this.dishSpecificImages[nameLower]) {
      return this.dishSpecificImages[nameLower];
    }
    const keywordMatch = this.getKeywordFoodImage(item.name);
    if (keywordMatch) {
      return keywordMatch;
    }
    return '';
  }

  public handleMenuImageError(event: Event, item: MenuItem): void {
    const img = event.target as HTMLImageElement | null;
    if (!img) return;

    if (img.dataset['fallbackApplied'] !== '1') {
      img.dataset['fallbackApplied'] = '1';
      const keywordMatch = this.getKeywordFoodImage(item.name);
      if (keywordMatch && keywordMatch.startsWith('http') && img.src !== keywordMatch) {
        img.src = keywordMatch;
        return;
      }
    }

    img.style.display = 'none';
  }

  public calculateEarnedPoints(paidAmount: unknown): number {
    const numeric = Number(paidAmount) || 0;
    if (numeric < 100) return 0;
    return Math.floor(numeric / 100) * 10;
  }

  public toNum(val: unknown): number {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }

  public normalizePaymentStatus(order: Partial<KitchenOrder>, fallbackStatus?: string): 'Paid' | 'Pending' | 'Failed' {
    const raw = String(order.payment_status || fallbackStatus || '').trim().toLowerCase();
    if (raw === 'paid' || raw === 's' || raw === 'success' || raw === 'completed') {
      return 'Paid';
    }
    if (raw === 'failed' || raw === 'f' || raw === 'cancelled' || raw === 'canceled' || raw === 'void') {
      return 'Failed';
    }
    return 'Pending';
  }

  public formatPaymentMethodLabel(order: Partial<KitchenOrder>): string {
    const raw = String(order.payment_method || '').trim().toLowerCase();
    if (raw === 'online' || raw === 'xendit' || raw === 'gcash' || raw === 'maya') {
      return 'GCash / Maya (Xendit)';
    }
    return 'Cash';
  }

  public showToast(message: string, type: 'success' | 'warning' | 'info' = 'info'): void {
    this.toastType.set(type);
    this.toastMessage.set(message);
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.toastMessage.set(null);
    }, 3500);
  }

  private parseOptionsField(row: Record<string, unknown>): string[] {
    if (Array.isArray(row['options'])) {
      return row['options'].map(o => String(o).trim()).filter(Boolean);
    }
    if (typeof row['options_json'] === 'string' && row['options_json'].trim()) {
      try {
        const parsed = JSON.parse(row['options_json']);
        if (Array.isArray(parsed)) {
          return parsed.map(o => String(o).trim()).filter(Boolean);
        }
      } catch {
        return row['options_json'].split(',').map(o => o.trim()).filter(Boolean);
      }
    }
    return [];
  }

  public async loadProductsFromAPI(): Promise<void> {
    try {
      const rows = await firstValueFrom(
        this.http.get<Record<string, unknown>[]>(`${this.apiBaseUrl}/api/products`)
      );
      if (!Array.isArray(rows)) return;

      const parsedItems: MenuItem[] = rows.map(r => {
        const opts = this.parseOptionsField(r);
        const limit = Number(r['option_limit']) > 0 ? Number(r['option_limit']) : 1;
        return {
          id: Number(r['product_id']),
          sku: String(r['sku'] || ''),
          name: String(r['name'] || ''),
          categoryName: String(r['category_name'] || 'Main Dish'),
          price: Number(r['price'] || 0),
          desc: String(r['description'] || 'Freshly prepared kitchen item'),
          isAvailable: r['is_available'] === 1 || r['is_available'] === true,
          options: opts,
          optionLimit: limit,
          hasOptions: opts.length > 0,
          imageUrl: typeof r['image_url'] === 'string' ? r['image_url'] : ''
        };
      });

      this.menuItems.set(parsedItems);

      const pricesMap: Record<number, string> = {};
      const limitsMap: Record<number, string> = {};
      const optionsMap: Record<number, string> = {};
      for (const item of parsedItems) {
        pricesMap[item.id] = item.price.toFixed(2);
        limitsMap[item.id] = String(item.optionLimit);
        optionsMap[item.id] = item.options.join(', ');
      }
      this.adminEditPrices.set(pricesMap);
      this.adminEditLimits.set(limitsMap);
      this.adminEditOptions.set(optionsMap);

      const presentCats = [...new Set(parsedItems.map(i => i.categoryName).filter(Boolean))];
      const orderedCats = [
        ...this.preferredCategoryOrder.filter(c => presentCats.includes(c)),
        ...presentCats.filter(c => !this.preferredCategoryOrder.includes(c))
      ];
      this.categories.set(['All', ...orderedCats]);

      if (!this.orderCategories().includes(this.selectedCategory())) {
        this.selectedCategory.set('All');
      }
      if (!this.categories().includes(this.staffSelectedCategory())) {
        this.staffSelectedCategory.set('All');
      }
      if (!this.categories().includes(this.adminSelectedCategory())) {
        this.adminSelectedCategory.set('All');
      }

      this.activeCart.update(cart =>
        cart.filter(cartItem => {
          const latest = parsedItems.find(m => m.id === cartItem.id);
          return Boolean(latest && latest.isAvailable);
        })
      );
    } catch (err) {
      console.error('Failed to load products:', err);
    }
  }

  public getAdminPriceInput(id: number): string {
    return this.adminEditPrices()[id] ?? '0.00';
  }

  public setAdminPriceInput(id: number, value: string): void {
    this.adminEditPrices.update(prev => ({ ...prev, [id]: value }));
  }

  public getAdminLimitInput(id: number): string {
    return this.adminEditLimits()[id] ?? '1';
  }

  public setAdminLimitInput(id: number, value: string): void {
    this.adminEditLimits.update(prev => ({ ...prev, [id]: value }));
  }

  public getAdminOptionsInput(id: number): string {
    return this.adminEditOptions()[id] ?? '';
  }

  public setAdminOptionsInput(id: number, value: string): void {
    this.adminEditOptions.update(prev => ({ ...prev, [id]: value }));
  }

  private async checkExistingUserSession(): Promise<void> {
    const url = new URL(window.location.href);
    const isXenditReturn = ['xendit_status', 'xendit_refno', 'xendit_code']
      .some(key => url.searchParams.has(key));
    const saved = localStorage.getItem('mrHungryUserSession');

    if (isXenditReturn) {
      if (saved) {
        try {
          const parsed = JSON.parse(saved) as AuthUser;
          if (parsed && parsed.username && !parsed.isGuest) {
            this.currentUser.set(parsed);
            return;
          }
          localStorage.removeItem('mrHungryUserSession');
        } catch {
          localStorage.removeItem('mrHungryUserSession');
        }
      }

      this.currentUser.set(null);
      return;
    }

    localStorage.removeItem('mrHungryUserSession');
    this.currentUser.set(null);
    this.stopQrCameraScanner();
    this.showAuthChoiceScreen();
  }

  private async checkXenditReturnOnInit(): Promise<void> {
    const url = new URL(window.location.href);
    const params = url.searchParams;
    const xenditStatus = params.get('xendit_status');
    const xenditRefNo = params.get('xendit_refno');
    const xenditCode = params.get('xendit_code');

    if (!xenditStatus && !xenditRefNo && !xenditCode) {
      return;
    }

    ['xendit_status', 'xendit_refno', 'xendit_code'].forEach(k => params.delete(k));
    const cleanSearch = params.toString();
    const cleanUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`;
    window.history.replaceState({}, document.title, cleanUrl);

    const lookupKey = (xenditCode || xenditRefNo || '').trim();
    let orderData: KitchenOrder | undefined;

    if (lookupKey) {
      try {
        const res = await firstValueFrom(
          this.http.get<{ order?: KitchenOrder }>(
            `${this.apiBaseUrl}/api/orders?code=${encodeURIComponent(lookupKey)}`
          )
        );
        orderData = res.order;
      } catch {
        // Fallback to status query param if backend does not return an order yet
      }
    }

    const effectiveStatus = this.normalizePaymentStatus(orderData || {}, xenditStatus || undefined);
    const orderCode =
      orderData?.qr_code_hash ||
      xenditCode ||
      (orderData?.order_id ? `MHK ${orderData.order_id}` : 'PENDING');
    const rawDate = orderData?.order_date || orderData?.created_at;

    this.checkoutIsHistoryPreview.set(true);
    this.orderSubmittedAndSaved.set(true);
    this.receiptDateText.set(
      rawDate
        ? new Date(rawDate).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
        : new Date().toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
    );
    this.receiptOrderIdText.set(
      orderData?.order_id ? String(orderData.order_id).padStart(4, '0') : 'NEW'
    );
    this.receiptOrderCodeText.set(orderCode);
    this.receiptTotalAmount.set(Number(orderData?.total_amount || 0));
    this.receiptDiscountAmount.set(Number(orderData?.discount_amount || 0));
    this.receiptVoucherLabel.set(
      orderData?.voucher_code ? `VOUCHER (${orderData.voucher_code})` : 'VOUCHER DISCOUNT'
    );
    this.receiptPointsNote.set(
      orderData?.points_awarded
        ? `+${Number(orderData?.points_earned || 0)} PTS credited`
        : `+${Number(orderData?.points_earned || 0)} PTS upon counter completion`
    );
    this.receiptItems.set(Array.isArray(orderData?.items) ? orderData.items : []);
    this.receiptPaymentMethodText.set('GCash / Maya (Xendit)');
    this.receiptPaymentStatus.set(effectiveStatus);
    this.receiptXenditInvoiceId.set(xenditRefNo || orderData?.xendit_invoice_id || '');

    const scanned = Number(orderData?.is_archived) === 1 &&
      Number(orderData?.qr_scanned) === 1;
    this.receiptQrScanned.set(scanned);
    this.receiptQrDataUrl.set(
      !scanned && orderCode && orderCode !== 'PENDING'
        ? await this.generateQrDataUrl(orderCode)
        : ''
    );

    this.setCheckoutModalOpen(true);
    if (this.currentUser() && !this.isGuest()) {
      void this.loadUserPointsAndVouchers();
    }

    if (effectiveStatus === 'Paid') {
      this.showToast(`Payment Paid via Xendit (${orderCode})!`, 'success');
    } else if (effectiveStatus === 'Failed') {
      this.showToast(`Payment Failed or cancelled for ${orderCode}.`, 'warning');
    } else {
      this.showToast(`Xendit payment status: Pending (${orderCode}).`, 'info');
    }
  }

  public showAuthChoiceScreen(): void {
    this.stopQrCameraScanner();
    this.generatedStaffPassword.set(null);
    this.staffAccessCode = '';
    this.activeScreen.set('auth');
    this.authFormMode.set('choice');
  }

  public selectDevice(device: 'phone' | 'laptop'): void {
    this.deviceMode.set(device);
    this.authFormMode.set('choice');
  }

  public changeDeviceChoice(): void {
    this.deviceMode.set(null);
    this.authFormMode.set('choice');
  }

  public showAuthForm(mode: 'login' | 'signup'): void {
    this.generatedStaffPassword.set(null);
    this.staffAccessCode = '';
    this.activeScreen.set('auth');
    this.authFormMode.set(mode);
  }

  public openStaffSignupForm(): void {
    this.stopQrCameraScanner();
    this.generatedStaffPassword.set(null);
    this.staffSignupEmail = '';
    this.staffSignupUsername = '';
    this.staffSignupRole = 'cashier';
    this.staffAccessCode = '';
    this.activeScreen.set('auth');
    this.authFormMode.set('staff-signup');
  }

  public async handleStaffAccountSignup(event: Event): Promise<void> {
    event.preventDefault();
    if (this.creatingStaffAccount()) return;

    const email = this.staffSignupEmail.trim();
    const username = this.staffSignupUsername.trim();
    const role = this.staffSignupRole;
    const accessCode = this.staffAccessCode.trim();

    if (!email || !username || !accessCode) {
      this.showToast('Please enter email, username, and the restricted access code.', 'warning');
      return;
    }

    this.creatingStaffAccount.set(true);
    this.generatedStaffPassword.set(null);

    try {
      const data = await firstValueFrom(
        this.http.post<{
          user?: AuthUser;
          generatedPassword?: string;
          error?: string;
        }>(`${this.apiBaseUrl}/api/staff/signup`, {
          email,
          username,
          role,
          accessCode
        })
      );

      if (!data.user || !data.generatedPassword) {
        this.showToast(data.error || 'Failed to generate staff/admin account.', 'warning');
        return;
      }

      this.generatedStaffPassword.set(data.generatedPassword);
      this.staffSignupEmail = '';
      this.staffSignupUsername = '';
      this.staffAccessCode = '';
      this.showToast(
        `${role.toUpperCase()} account created for ${data.user.username}. Copy the generated password now!`,
        'success'
      );
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error ||
        'Cannot connect to backend server port 5001.';
      this.showToast(msg, 'warning');
    } finally {
      this.creatingStaffAccount.set(false);
    }
  }

  public async handleInitialAuthSubmit(event: Event, mode: 'login' | 'signup'): Promise<void> {
    event.preventDefault();
    if (mode === 'signup') {
      const email = this.signupEmail.trim();
      const username = this.signupUsername.trim();
      const password = this.signupPassword;
      const confirmPassword = this.signupConfirmPassword;

      if (!email || !username || !password || !confirmPassword) {
        this.showToast('Please fill in email, username, password, and confirm password.', 'warning');
        return;
      }
      if (password !== confirmPassword) {
        this.showToast('Password and Confirm Password do not match.', 'warning');
        return;
      }

      try {
        const data = await firstValueFrom(
          this.http.post<{ user?: AuthUser; error?: string }>(`${this.apiBaseUrl}/api/register`, {
            email,
            username,
            password,
            confirmPassword
          })
        );
        const user: AuthUser = data.user || { username, email, role: 'customer', points_balance: 0 };
        this.currentUser.set(user);
        localStorage.setItem('mrHungryUserSession', JSON.stringify(user));
        this.signupEmail = '';
        this.signupUsername = '';
        this.signupPassword = '';
        this.signupConfirmPassword = '';
        this.showToast(`Account created! Welcome, ${user.username}!`, 'success');
        await this.routeUserToDashboard(user);
      } catch (err: unknown) {
        const msg =
          (err as { error?: { error?: string } })?.error?.error ||
          'Cannot connect to backend server port 5001.';
        this.showToast(msg, 'warning');
      }
    } else {
      const identifier = this.loginIdentifier.trim();
      const password = this.loginPassword;
      if (!identifier || !password) {
        this.showToast('Please enter your username/email and password.', 'warning');
        return;
      }

      try {
        const data = await firstValueFrom(
          this.http.post<{ user?: AuthUser; error?: string }>(`${this.apiBaseUrl}/api/login`, {
            identifier,
            password
          })
        );
        if (!data.user) {
          this.showToast(data.error || 'Invalid username/email or password.', 'warning');
          return;
        }
        this.pendingStaffCurrentPassword =
          Number(data.user.must_change_password) === 1 ? password : '';
        this.currentUser.set(data.user);
        localStorage.setItem('mrHungryUserSession', JSON.stringify(data.user));
        this.loginIdentifier = '';
        this.loginPassword = '';
        this.showToast(`Welcome back, ${data.user.username}!`, 'success');
        await this.routeUserToDashboard(data.user);
      } catch (err: unknown) {
        const msg =
          (err as { error?: { error?: string } })?.error?.error ||
          'Cannot connect to backend server port 5001.';
        this.showToast(msg, 'warning');
      }
    }
  }

  public async continueAsGuest(): Promise<void> {
    const guestUser: AuthUser = { username: 'Guest', role: 'guest', isGuest: true };
    this.currentUser.set(guestUser);
    localStorage.setItem('mrHungryUserSession', JSON.stringify(guestUser));
    this.activeCart.set([]);
    this.selectedCartVoucherId.set(null);
    await this.loadProductsFromAPI();
    this.activeScreen.set('ordering');
    this.showToast('Viewing Menu as Guest (menu only).', 'info');
  }

  public async routeUserToDashboard(user: AuthUser): Promise<void> {
    if (this.isGuest()) {
      this.activeCart.set([]);
      this.selectedCartVoucherId.set(null);
      await this.loadProductsFromAPI();
      this.activeScreen.set('ordering');
      return;
    }

    const role = String(user?.role || 'customer').toLowerCase();
    if (role === 'cashier' || role === 'owner' || role === 'admin') {
      if (Number(user.must_change_password) === 1) {
        this.staffNewPassword = '';
        this.staffConfirmPassword = '';
        this.activeScreen.set('staff-password-required');
        return;
      }
      this.activeScreen.set('staff-admin');
      this.matchedOrder.set(null);
      await this.loadProductsFromAPI();
      if (role === 'cashier') {
        this.switchStaffSection('menu');
      } else {
        this.switchAdminSection('menu');
      }
      await this.loadCashierReservations();
      await this.loadArchivedOrders();
      return;
    }

    this.stopQrCameraScanner();
    this.activeScreen.set('website');
    this.websitePage.set('home');
    await this.loadUserPointsAndVouchers();
  }

  public beginStaffPasswordChange(): void {
    this.staffNewPassword = '';
    this.staffConfirmPassword = '';
    this.activeScreen.set('staff-password-change');
  }

  public async handleStaffPasswordChange(event: Event): Promise<void> {
    event.preventDefault();
    const user = this.currentUser();
    const userId = Number(user?.user_id || user?.id);
    if (!user || !Number.isInteger(userId) || userId <= 0 || !this.pendingStaffCurrentPassword) {
      this.showToast('Please log in again with your generated staff password.', 'warning');
      this.confirmLogoutAction();
      return;
    }

    if (this.staffNewPassword.length < 8) {
      this.showToast('New password must be at least 8 characters long.', 'warning');
      return;
    }
    if (this.staffNewPassword !== this.staffConfirmPassword) {
      this.showToast('Password and Confirm Password do not match.', 'warning');
      return;
    }
    if (this.staffNewPassword === this.pendingStaffCurrentPassword) {
      this.showToast('Choose a password different from the generated password.', 'warning');
      return;
    }

    try {
      await firstValueFrom(
        this.http.post<{ message?: string; error?: string }>(
          `${this.apiBaseUrl}/api/staff/change-password`,
          {
            user_id: userId,
            current_password: this.pendingStaffCurrentPassword,
            new_password: this.staffNewPassword,
            confirm_password: this.staffConfirmPassword
          }
        )
      );

      const updatedUser: AuthUser = { ...user, must_change_password: 0 };
      this.currentUser.set(updatedUser);
      localStorage.setItem('mrHungryUserSession', JSON.stringify(updatedUser));
      this.pendingStaffCurrentPassword = '';
      this.staffNewPassword = '';
      this.staffConfirmPassword = '';
      this.showToast('Password changed. Your staff dashboard is now available.', 'success');
      await this.routeUserToDashboard(updatedUser);
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error ||
        'Could not change your password. Please try again.';
      this.showToast(msg, 'warning');
    }
  }

  public showWebsitePage(page: 'home' | 'menus' | 'contact' | 'reservations' | 'orders' | 'points'): void {
    if (!this.currentUser() || this.isGuest()) {
      this.activeScreen.set('ordering');
      return;
    }
    this.activeScreen.set('website');
    this.websitePage.set(page);
    if (page === 'menus') {
      void this.loadProductsFromAPI();
    } else if (page === 'reservations') {
      void this.openCustomerReservationsView();
    } else if (page === 'orders') {
      void this.openCustomerOrdersView();
    } else if (page === 'points') {
      void this.openCustomerPointsView();
    }
  }

  public async enterOrdering(): Promise<void> {
    if (this.isGuest()) {
      this.activeScreen.set('ordering');
      return;
    }
    this.mobileCartOpen.set(false);
    this.activeScreen.set('ordering');
    await this.loadProductsFromAPI();
    await this.loadUserPointsAndVouchers();
  }

  public exitOrdering(): void {
    if (!this.currentUser() || this.isGuest()) return;
    this.mobileCartOpen.set(false);
    this.activeScreen.set('website');
    this.websitePage.set('home');
  }

  // Loyalty Points & Vouchers
  public async loadUserPointsAndVouchers(): Promise<void> {
    const userId = this.authenticatedUserId();
    if (!userId) return;
    try {
      const data = await firstValueFrom(
        this.http.get<{ points_balance?: number; vouchers?: UserVoucher[] }>(
          `${this.apiBaseUrl}/api/users/${encodeURIComponent(String(userId))}/loyalty`
        )
      );
      this.userPointsBalance.set(Number(data.points_balance || 0));
      const vouchers = Array.isArray(data.vouchers) ? data.vouchers : [];
      this.userVouchers.set(vouchers);

      const chosenId = this.selectedCartVoucherId();
      if (chosenId) {
        const stillAvailable = vouchers.some(
          v => Number(v.voucher_id) === Number(chosenId) && String(v.status).toLowerCase() === 'available'
        );
        if (!stillAvailable) {
          this.selectedCartVoucherId.set(null);
        }
      }
    } catch (err) {
      console.error('Failed to load user points/vouchers:', err);
    }
  }

  public openVoucherClaimModal(pointsCost: number): void {
    const tier = this.voucherTiers.find(t => t.points === Number(pointsCost));
    if (!tier) return;
    if (this.userPointsBalance() < tier.points) {
      this.showToast(`You need ${tier.points} points to claim this voucher.`, 'warning');
      return;
    }
    this.pendingClaimTier.set(tier);
  }

  public closeVoucherClaimModal(): void {
    this.pendingClaimTier.set(null);
  }

  public async confirmVoucherClaimAction(): Promise<void> {
    const tier = this.pendingClaimTier();
    const userId = this.authenticatedUserId();
    if (!tier || !userId) return;

    try {
      const data = await firstValueFrom(
        this.http.post<{ message?: string; error?: string }>(
          `${this.apiBaseUrl}/api/vouchers/claim`,
          { user_id: userId, points_cost: tier.points }
        )
      );
      this.closeVoucherClaimModal();
      await this.loadUserPointsAndVouchers();
      this.showToast(data.message || 'Voucher claimed and saved to My Vouchers!', 'success');
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error ||
        'Cannot connect to backend server port 5001.';
      this.showToast(msg, 'warning');
    }
  }

  public async useVoucherInOrder(voucherId: number): Promise<void> {
    this.selectedCartVoucherId.set(Number(voucherId));
    await this.enterOrdering();
    this.showToast('Voucher selected! Add your food and checkout whenever ready.', 'success');
  }

  public handleCartVoucherChange(value: string): void {
    this.selectedCartVoucherId.set(value ? Number(value) : null);
    if (this.checkoutModalOpen() && !this.checkoutIsHistoryPreview()) {
      this.refreshCheckoutPreviewTotals();
    }
  }

  public async openCustomerPointsView(): Promise<void> {
    if (this.isGuest()) {
      this.activeScreen.set('ordering');
      return;
    }
    const userId = this.authenticatedUserId();
    if (!userId) {
      this.showToast('Please log in to view your points.', 'warning');
      return;
    }
    this.activeScreen.set('website');
    this.websitePage.set('points');
    await this.loadUserPointsAndVouchers();
    try {
      const rows = await firstValueFrom(
        this.http.get<KitchenOrder[]>(`${this.apiBaseUrl}/api/orders?user_id=${encodeURIComponent(String(userId))}`)
      );
      if (Array.isArray(rows)) {
        this.customerOrders.set(rows);
      }
    } catch {
      // Non-blocking activity history refresh
    }
  }

  // Menu & Cart
  public isBestSeller(item: MenuItem): boolean {
    return this.bestSellerProductNames.has(item.name.toLowerCase().replace(/[^a-z0-9]/g, ''));
  }

  public selectCategory(cat: string): void {
    this.selectedCategory.set(cat || 'All');
  }

  public handleAddToCartClick(item: MenuItem): void {
    if (this.isGuest()) {
      this.showToast('Ordering is not available in Guest mode.', 'info');
      return;
    }
    if (!item.isAvailable) {
      this.showToast('This item is currently unavailable.', 'warning');
      return;
    }
    if (item.hasOptions && item.options.length > 0) {
      this.openModifierModal(item);
    } else {
      this.addItemToCart(item, [], 1);
    }
  }

  public openModifierModal(item: MenuItem): void {
    if (this.isGuest()) return;
    this.activeModalItem.set(item);
    this.selectedModalFlavors.set([]);
    this.modalQty.set(1);
  }

  public toggleFlavorSelection(flavor: string): void {
    const item = this.activeModalItem();
    const limit = Math.max(1, item?.optionLimit ?? 1);
    const current = [...this.selectedModalFlavors()];
    const idx = current.indexOf(flavor);

    if (idx > -1) {
      current.splice(idx, 1);
    } else if (current.length >= limit) {
      if (limit === 1) {
        this.selectedModalFlavors.set([flavor]);
      } else {
        this.showToast(`You can only select up to ${limit} options`, 'warning');
      }
      return;
    } else {
      current.push(flavor);
    }
    this.selectedModalFlavors.set(current);
  }

  public changeModalQuantity(delta: number): void {
    this.modalQty.set(Math.max(1, this.modalQty() + delta));
  }

  public confirmModifierAdd(): void {
    const item = this.activeModalItem();
    if (!item || this.isGuest()) return;
    if (this.selectedModalFlavors().length === 0) {
      this.showToast('Please choose at least 1 option', 'warning');
      return;
    }
    this.addItemToCart(item, [...this.selectedModalFlavors()], this.modalQty());
    this.closeModifierModal();
  }

  public closeModifierModal(): void {
    this.activeModalItem.set(null);
    this.selectedModalFlavors.set([]);
    this.modalQty.set(1);
  }

  public addItemToCart(item: MenuItem, flavors: string[] = [], quantity = 1): void {
    if (this.isGuest()) return;
    const flavorKey = [...flavors].sort().join(', ');
    const current = [...this.activeCart()];
    const existingIndex = current.findIndex(
      i => i.id === item.id && i.flavorsKey === flavorKey && !(i.notes || '').trim()
    );
    if (existingIndex > -1) {
      current[existingIndex] = {
        ...current[existingIndex],
        quantity: current[existingIndex].quantity + quantity
      };
    } else {
      current.push({
        cartItemId: Date.now() + Math.random(),
        id: item.id,
        name: item.name,
        price: item.price,
        flavors,
        flavorsKey: flavorKey,
        quantity,
        notes: ''
      });
    }
    this.activeCart.set(current);
    this.showToast(`Added ${item.name} to Order`, 'success');
  }

  public updateItemQuantity(cartItemId: number, delta: number): void {
    if (this.isGuest()) return;
    const updated = this.activeCart()
      .map(i => (i.cartItemId === cartItemId ? { ...i, quantity: i.quantity + delta } : i))
      .filter(i => i.quantity > 0);
    this.activeCart.set(updated);
  }

  public removeItemFromCart(cartItemId: number): void {
    if (this.isGuest()) return;
    this.activeCart.set(this.activeCart().filter(i => i.cartItemId !== cartItemId));
    this.showToast('Item removed from cart', 'info');
  }

  public clearCurrentCart(): void {
    if (this.isGuest() || this.activeCart().length === 0) return;
    this.activeCart.set([]);
    this.showToast('Cleared order cart', 'info');
  }

  public toggleMobileCart(): void {
    if (this.isGuest()) return;
    this.mobileCartOpen.update(v => !v);
  }

  // Checkout, Xendit & QR Receipt
  private async generateQrDataUrl(textValue: string): Promise<string> {
    try {
      return await QRCode.toDataURL(textValue, {
        width: 164,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' }
      });
    } catch {
      console.error('Failed to generate local QR code');
    }
    return `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(textValue)}`;
  }

  private refreshCheckoutPreviewTotals(): void {
    const { selectedVoucher, discount, finalTotal, estPoints } = this.cartTotals();
    this.receiptDiscountAmount.set(discount);
    this.receiptVoucherLabel.set(selectedVoucher ? `VOUCHER (${selectedVoucher.voucher_code})` : '');
    this.receiptTotalAmount.set(finalTotal);
    this.receiptPointsNote.set(`+${estPoints} PTS upon counter completion`);
  }

  public async openCheckoutModal(): Promise<void> {
    if (this.isGuest()) {
      this.showToast('Ordering and payment are not available in Guest mode.', 'info');
      return;
    }
    if (this.activeCart().length === 0) {
      this.showToast('Cart is empty!', 'warning');
      return;
    }
    await this.loadUserPointsAndVouchers();
    this.checkoutIsHistoryPreview.set(false);
    this.orderSubmittedAndSaved.set(false);
    this.submittingOrder.set(false);
    this.receiptQrScanned.set(false);
    this.receiptQrDataUrl.set('');
    this.receiptXenditInvoiceId.set('');
    this.receiptPaymentMethodText.set(
      this.selectedPaymentMethod() === 'Online' ? 'GCash / Maya (Xendit)' : 'Cash'
    );
    this.receiptPaymentStatus.set('Pending');
    this.receiptDateText.set(
      new Date().toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
    );
    this.receiptOrderIdText.set('NEW');
    this.receiptOrderCodeText.set('PENDING SAVE');
    this.refreshCheckoutPreviewTotals();
    this.receiptItems.set(
      this.activeCart().map(i => ({
        id: i.id,
        name: i.name,
        price: i.price,
        flavors: i.flavors,
        quantity: i.quantity
      }))
    );
    this.mobileCartOpen.set(false);
    this.setCheckoutModalOpen(true);
  }

  public closeCheckoutModal(): void {
    this.setCheckoutModalOpen(false);
    if (this.orderSubmittedAndSaved()) {
      if (this.currentUser() && !this.isGuest()) {
        void this.openCustomerOrdersView();
      } else if (!this.currentUser()) {
        this.showAuthChoiceScreen();
      }
    }
  }

  private setCheckoutModalOpen(isOpen: boolean): void {
    this.checkoutModalOpen.set(isOpen);
    document.body.classList.toggle('mh-checkout-modal-open', isOpen);
  }

  public selectPayment(method: PaymentSelection): void {
    this.selectedPaymentMethod.set(method);
    this.receiptPaymentMethodText.set(
      method === 'Online' ? 'GCash / Maya (Xendit)' : 'Cash'
    );
  }

  public async submitOrderAndGenerateQr(): Promise<void> {
    if (this.isGuest() || this.submittingOrder()) return;
    const userId = this.authenticatedUserId();
    if (!userId) {
      this.showToast('Please log in to place an order.', 'warning');
      return;
    }
    if (this.activeCart().length === 0) {
      this.showToast('Your cart is empty.', 'warning');
      return;
    }

    const method = this.selectedPaymentMethod();
    const subtotal = this.activeCart().reduce((sum, item) => sum + item.price * item.quantity, 0);
    const itemsSnapshot = this.activeCart().map(item => ({
      id: item.id,
      name: item.name,
      price: item.price,
      flavors: item.flavors || [],
      quantity: item.quantity
    }));
    const voucherToApply = this.selectedCartVoucherId() || null;

    this.submittingOrder.set(true);
    try {
      const orderRes = await firstValueFrom(
        this.http.post<{ order?: KitchenOrder; error?: string }>(`${this.apiBaseUrl}/api/orders`, {
          user_id: userId,
          total_amount: Number(subtotal.toFixed(2)),
          status: 'Pending',
          payment_method: method === 'Online' ? 'Online' : 'Cash',
          payment_status: 'Pending',
          items: itemsSnapshot,
          voucher_id: voucherToApply
        })
      );

      if (!orderRes.order) {
        this.showToast(orderRes.error || 'Could not create order.', 'warning');
        this.submittingOrder.set(false);
        return;
      }

      const createdOrder = orderRes.order;
      this.customerOrders.update(orders => [
        createdOrder,
        ...orders.filter(order => Number(order.order_id) !== Number(createdOrder.order_id))
      ]);
      const orderCode = createdOrder.qr_code_hash || `MHK ${createdOrder.order_id}`;
      const finalAmount = Number(createdOrder.total_amount ?? this.cartTotals().finalTotal);

      this.receiptOrderIdText.set(String(createdOrder.order_id).padStart(4, '0'));
      this.receiptOrderCodeText.set(orderCode);
      this.receiptTotalAmount.set(finalAmount);
      this.receiptPaymentMethodText.set(
        method === 'Online' ? 'GCash / Maya (Xendit)' : 'Cash'
      );
      this.receiptPaymentStatus.set(this.normalizePaymentStatus(createdOrder, 'Pending'));

      if (method === 'Online') {
        const currentUser = this.currentUser();
        const dpInit = await firstValueFrom(
          this.http.post<{
            payment_url?: string;
            redirect_url?: string;
            url?: string;
            refno?: string;
            error?: string;
          }>(`${this.apiBaseUrl}/api/payments/xendit/init`, {
            order_id: createdOrder.order_id,
            user_id: userId,
            email: currentUser?.email || '',
            username: currentUser?.username || '',
            amount: Number(finalAmount.toFixed(2)),
            description: `Mr. Hungry Kitchen Order ${orderCode}`,
            qr_code_hash: orderCode
          })
        );

        const redirectUrl = dpInit.payment_url || dpInit.redirect_url || dpInit.url;
        if (!redirectUrl) {
          this.showToast(
            dpInit.error || 'Xendit payment URL was not returned by the server.',
            'warning'
          );
          this.submittingOrder.set(false);
          return;
        }

        if (dpInit.refno) {
          this.receiptXenditInvoiceId.set(dpInit.refno);
        }
        this.activeCart.set([]);
        this.selectedCartVoucherId.set(null);
        this.showToast('Redirecting to Xendit (GCash / Maya)...', 'info');
        const deviceMode = this.deviceMode();
        if (deviceMode) {
          sessionStorage.setItem(this.pendingPaymentDeviceStorageKey, deviceMode);
        }
        window.location.href = redirectUrl;
        return;
      }

      this.receiptQrDataUrl.set(await this.generateQrDataUrl(orderCode));
      this.activeCart.set([]);
      this.selectedCartVoucherId.set(null);
      this.orderSubmittedAndSaved.set(true);
      this.setCheckoutModalOpen(true);
      await this.loadUserPointsAndVouchers();
      this.showToast(`Order saved! Code: ${orderCode} (Cash — Pending)`, 'success');
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error ||
        'Cannot connect to backend server port 5001.';
      this.showToast(msg, 'warning');
    } finally {
      this.submittingOrder.set(false);
    }
  }

  // Customer Orders & Reservations
  public async openCustomerOrdersView(): Promise<void> {
    if (this.isGuest()) {
      this.activeScreen.set('ordering');
      return;
    }
    const userId = this.authenticatedUserId();
    if (!userId) {
      this.showToast('Please log in to view your orders.', 'warning');
      return;
    }
    this.activeScreen.set('website');
    this.websitePage.set('orders');
    await Promise.all([
      this.refreshCustomerOrders(true),
      this.loadUserPointsAndVouchers()
    ]);
  }

  private async refreshCustomerOrders(showError: boolean): Promise<void> {
    const userId = this.authenticatedUserId();
    if (!userId || this.refreshingCustomerOrders) return;
    this.refreshingCustomerOrders = true;
    try {
      const rows = await firstValueFrom(
        this.http.get<KitchenOrder[]>(`${this.apiBaseUrl}/api/orders?user_id=${encodeURIComponent(String(userId))}`)
      );
      this.customerOrders.set(Array.isArray(rows) ? rows : []);
    } catch (err) {
      console.error(err);
      if (showError) {
        this.showToast('Could not load order history from server.', 'warning');
      }
    } finally {
      this.refreshingCustomerOrders = false;
    }
  }

  private async refreshOpenReceiptPaymentStatus(): Promise<void> {
    if (this.refreshingReceiptPaymentStatus) return;
    const orderCode = this.receiptOrderCodeText().trim();
    if (!orderCode || orderCode === 'PENDING SAVE' || orderCode === 'MHK ---') return;

    this.refreshingReceiptPaymentStatus = true;
    try {
      const data = await firstValueFrom(
        this.http.get<{ order?: KitchenOrder; error?: string }>(
          `${this.apiBaseUrl}/api/orders?code=${encodeURIComponent(orderCode)}`
        )
      );
      if (!data.order || !this.checkoutModalOpen() || this.receiptOrderCodeText() !== orderCode) return;
      this.receiptPaymentStatus.set(this.normalizePaymentStatus(data.order, 'Pending'));
    } catch (err) {
      console.error('Failed to refresh open receipt payment status:', err);
    } finally {
      this.refreshingReceiptPaymentStatus = false;
    }
  }

  public formatOrderDate(order: KitchenOrder): string {
    const rawDate = order.order_date || order.created_at;
    return rawDate
      ? new Date(rawDate).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
      : 'Recent Order';
  }

  public async openPastOrderReceiptModal(orderId: number): Promise<void> {
    await this.refreshCustomerOrders(false);
    const order = this.customerOrders().find(o => Number(o.order_id) === Number(orderId));
    if (!order) return;

    const orderCode = order.qr_code_hash || `MHK ${order.order_id}`;
    const rawDate = order.order_date || order.created_at;
    this.checkoutIsHistoryPreview.set(true);
    this.orderSubmittedAndSaved.set(true);
    this.receiptDateText.set(
      rawDate ? new Date(rawDate).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' }) : '--/--/----'
    );
    this.receiptOrderIdText.set(String(order.order_id).padStart(4, '0'));
    this.receiptOrderCodeText.set(orderCode);
    this.receiptTotalAmount.set(Number(order.total_amount || 0));
    this.receiptDiscountAmount.set(Number(order.discount_amount || 0));
    this.receiptVoucherLabel.set(order.voucher_code ? `VOUCHER (${order.voucher_code})` : 'VOUCHER DISCOUNT');
    this.receiptPointsNote.set(
      order.points_awarded
        ? `+${Number(order.points_earned || 0)} PTS credited`
        : `+${Number(order.points_earned || 0)} PTS upon counter completion`
    );
    this.receiptItems.set(Array.isArray(order.items) ? order.items : []);
    this.receiptPaymentMethodText.set(this.formatPaymentMethodLabel(order));
    this.receiptPaymentStatus.set(this.normalizePaymentStatus(order, 'Pending'));
    this.receiptXenditInvoiceId.set(order.xendit_invoice_id || '');

    const scanned = Number(order.is_archived) === 1 &&
      Number(order.qr_scanned) === 1;
    this.receiptQrScanned.set(scanned);
    this.receiptQrDataUrl.set(scanned ? '' : await this.generateQrDataUrl(orderCode));
    this.setCheckoutModalOpen(true);
  }

  public openReservationModal(): void {
    if (this.isGuest() || !this.authenticatedUserId()) {
      this.showToast('Please log in to a customer account to make a reservation.', 'warning');
      return;
    }
    this.resDate = this.getLocalDateInputValue();
    this.reservationModalOpen.set(true);
  }

  public get minReservationDate(): string {
    return this.getLocalDateInputValue();
  }

  private getLocalDateInputValue(date = new Date()): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  public closeReservationModal(): void {
    this.reservationModalOpen.set(false);
  }

  public formatReservationPhoneInput(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;

    const rawValue = input.value;
    const selectionStart = input.selectionStart ?? rawValue.length;
    const selectionEnd = input.selectionEnd ?? selectionStart;
    const startDigitIndex = rawValue.slice(0, selectionStart).replace(/\D/g, '').length;
    const endDigitIndex = rawValue.slice(0, selectionEnd).replace(/\D/g, '').length;
    const startAfterSeparator = rawValue.slice(0, selectionStart).includes('-');
    const endAfterSeparator = rawValue.slice(0, selectionEnd).includes('-');
    const digits = rawValue.replace(/\D/g, '').slice(0, 11);
    const formattedPhone = this.formatPhoneDigits(digits);
    const formattedSelectionStart = this.phoneCaretPosition(
      formattedPhone,
      Math.min(startDigitIndex, digits.length),
      startAfterSeparator
    );
    const formattedSelectionEnd = this.phoneCaretPosition(
      formattedPhone,
      Math.min(endDigitIndex, digits.length),
      endAfterSeparator
    );

    this.resPhone = formattedPhone;
    input.value = formattedPhone;
    input.setSelectionRange(formattedSelectionStart, formattedSelectionEnd);
    requestAnimationFrame(() => {
      if (document.activeElement === input && input.value === formattedPhone) {
        input.setSelectionRange(formattedSelectionStart, formattedSelectionEnd);
      }
    });
  }

  public formatReservationPhone(phone: string): string {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length === 11 ? this.formatPhoneDigits(digits) : phone;
  }

  public formatReservationTime(time: string): string {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
    if (!match) return String(time || '');

    const hour24 = Number(match[1]);
    const minute = Number(match[2]);
    if (hour24 > 23 || minute > 59) return time;

    const period = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 || 12;
    return `${hour12}:${match[2]} ${period}`;
  }

  private formatPhoneDigits(digits: string): string {
    if (digits.length <= 4) return digits;
    if (digits.length <= 7) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
    return `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7, 11)}`;
  }

  private phoneCaretPosition(value: string, digitIndex: number, afterSeparator: boolean): number {
    if (digitIndex === 0) return 0;

    let digitsSeen = 0;
    for (let index = 0; index < value.length; index += 1) {
      if (/\d/.test(value[index])) {
        digitsSeen += 1;
        if (digitsSeen === digitIndex) {
          return index + 1 + (afterSeparator && value[index + 1] === '-' ? 1 : 0);
        }
      }
    }

    return value.length;
  }

  public isReservationHourDisabled(hour: string): boolean {
    return this.resTimePeriod === 'AM' ? hour !== '11' : false;
  }

  public isReservationMinuteDisabled(minute: string): boolean {
    return this.resTimePeriod === 'PM' && this.resTimeHour === '11' && minute !== '00';
  }

  public onReservationPeriodChange(period: 'AM' | 'PM'): void {
    this.resTimePeriod = period;
    if (period === 'AM' && this.resTimeHour !== '11') {
      this.resTimeHour = '11';
    } else if (period === 'PM' && this.resTimeHour === '11') {
      this.resTimeMinute = '00';
    }
  }

  public onReservationHourChange(hour: string): void {
    this.resTimeHour = hour;
    if (this.resTimePeriod === 'PM' && hour === '11') {
      this.resTimeMinute = '00';
    }
  }

  private getReservationTime24(): string | null {
    const hour12 = Number(this.resTimeHour);
    const minute = Number(this.resTimeMinute);
    if (
      !Number.isInteger(hour12) ||
      hour12 < 1 ||
      hour12 > 12 ||
      !Number.isInteger(minute) ||
      minute < 0 ||
      minute > 59
    ) {
      return null;
    }

    const hour24 = (hour12 % 12) + (this.resTimePeriod === 'PM' ? 12 : 0);
    return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  public async submitReservation(event: Event): Promise<void> {
    event.preventDefault();
    const customerId = this.authenticatedUserId();
    if (this.isGuest() || !customerId) {
      this.showToast('You must be logged in to a customer account to make a reservation.', 'warning');
      this.closeReservationModal();
      return;
    }

    const full_name = this.resFullName.trim();
    const phoneDigits = this.resPhone.replace(/\D/g, '');
    const reservation_date = this.resDate;
    const reservation_time = this.getReservationTime24();
    const guests = this.resGuests;
    const notes = this.resNotes.trim();

    if (!full_name || !reservation_date || !reservation_time || !guests) {
      this.showToast('Please fill out all required fields', 'warning');
      return;
    }

    if (reservation_date < this.minReservationDate) {
      this.showToast('Choose a reservation date that is today or later.', 'warning');
      return;
    }

    if (!/^09\d{9}$/.test(phoneDigits)) {
      this.showToast('There is something wrong with the phone number. Enter 11 digits in the format 09XX-XXX-XXXX.', 'warning');
      return;
    }

    const phone = this.formatPhoneDigits(phoneDigits);

    try {
      await firstValueFrom(
        this.http.post(`${this.apiBaseUrl}/api/reservations`, {
          user_id: customerId,
          full_name,
          phone,
          reservation_date,
          reservation_time,
          guests: Number(guests),
          notes
        })
      );
      this.resFullName = '';
      this.resPhone = '';
      this.resTimeHour = '';
      this.resTimeMinute = '00';
      this.resTimePeriod = 'AM';
      this.resGuests = '2';
      this.resNotes = '';
      this.closeReservationModal();
      this.showToast('Reservation submitted! Only you, staff, and admin can view it.', 'success');
      await this.openCustomerReservationsView();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error ||
        'Cannot connect to backend server port 5001.';
      this.showToast(msg, 'warning');
    }
  }

  public async openCustomerReservationsView(): Promise<void> {
    if (this.isGuest()) {
      this.activeScreen.set('ordering');
      return;
    }
    const loggedInUserId = this.authenticatedUserId();
    if (!loggedInUserId) {
      this.showToast('Please log out and log back in to view your reservations.', 'warning');
      return;
    }
    this.activeScreen.set('website');
    this.websitePage.set('reservations');
    await this.refreshCustomerReservations(true);
  }

  private async refreshCustomerReservations(showError: boolean): Promise<void> {
    const loggedInUserId = this.authenticatedUserId();
    if (!loggedInUserId || this.refreshingCustomerReservations) return;
    this.refreshingCustomerReservations = true;
    try {
      const rows = await firstValueFrom(
        this.http.get<KitchenReservation[]>(
          `${this.apiBaseUrl}/api/reservations?user_id=${encodeURIComponent(String(loggedInUserId))}&role=customer`
        )
      );
      const owned = Array.isArray(rows) ? rows.filter(r => Number(r.user_id) === loggedInUserId) : [];
      this.customerReservations.set(owned);
    } catch (err) {
      console.error(err);
      if (showError) {
        this.showToast('Could not load reservations from server.', 'warning');
      }
    } finally {
      this.refreshingCustomerReservations = false;
    }
  }

  // Staff & Admin Operations
  public switchStaffSection(section: 'menu' | 'reservations' | 'archived-orders'): void {
    this.staffSection.set(section);
    if (section === 'reservations') {
      void this.loadCashierReservations();
    } else if (section === 'archived-orders') {
      void this.loadArchivedOrders();
    }
  }

  public switchAdminSection(section: 'menu' | 'reservations' | 'archived-orders' | 'add' | 'audit-log'): void {
    this.adminSection.set(section);
    if (section === 'reservations') {
      void this.loadCashierReservations();
    } else if (section === 'archived-orders') {
      void this.loadArchivedOrders();
    } else if (section === 'audit-log') {
      void this.loadAdminAuditLog();
    }
  }

  public async loadAdminAuditLog(): Promise<void> {
    const userId = this.auditActorUserId();
    if (!userId) {
      this.adminAuditLogError.set('Only admin accounts can view the audit log.');
      return;
    }

    this.adminAuditLogLoading.set(true);
    this.adminAuditLogError.set(null);
    try {
      const result = await firstValueFrom(
        this.http.get<{
          chain_valid: boolean;
          total_entries: number;
          entries: AdminAuditLogEntry[];
        }>(`${this.apiBaseUrl}/api/admin/audit-log?user_id=${encodeURIComponent(String(userId))}`)
      );
      this.adminAuditLog.set(result.entries || []);
      this.adminAuditLogTotalEntries.set(Number(result.total_entries) || 0);
      this.adminAuditLogChainValid.set(result.chain_valid);
    } catch (err: unknown) {
      this.adminAuditLogError.set(
        (err as { error?: { error?: string } })?.error?.error || 'Could not load the admin audit log.'
      );
      this.adminAuditLogChainValid.set(null);
    } finally {
      this.adminAuditLogLoading.set(false);
    }
  }

  public toggleArchivedReservations(): void {
    this.showArchivedReservations.update(v => !v);
    void this.loadCashierReservations();
  }

  public async loadCashierReservations(): Promise<void> {
    const role = this.roleLower();
    if (role !== 'cashier' && role !== 'owner' && role !== 'admin') return;
    try {
      const archiveParam = this.showArchivedReservations() ? '&include_archived=1' : '';
      const rows = await firstValueFrom(
        this.http.get<KitchenReservation[]>(
          `${this.apiBaseUrl}/api/reservations?role=${encodeURIComponent(role)}${archiveParam}`
        )
      );
      this.staffReservations.set(Array.isArray(rows) ? rows : []);
    } catch (err) {
      console.error(err);
    }
  }

  public async updateReservationStatus(reservationId: number, status: 'Accepted' | 'Rejected'): Promise<void> {
    try {
      await firstValueFrom(
        this.http.patch(`${this.apiBaseUrl}/api/reservations/${encodeURIComponent(String(reservationId))}/status`, {
          status,
          audit_actor_id: this.auditActorUserId()
        })
      );
      this.showToast(`Reservation #${reservationId} updated to ${status}.`, 'success');
      await this.loadCashierReservations();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error || 'Could not update reservation status.';
      this.showToast(msg, 'warning');
    }
  }

  public async archiveReservation(reservationId: number, isArchived: number): Promise<void> {
    try {
      await firstValueFrom(
        this.http.patch(`${this.apiBaseUrl}/api/reservations/${encodeURIComponent(String(reservationId))}/archive`, {
          is_archived: isArchived,
          audit_actor_id: this.auditActorUserId()
        })
      );
      this.showToast(
        isArchived ? `Reservation #reservationIdarchived.`:`Reservation#{reservationId} restored.`,
        'success'
      );
      await this.loadCashierReservations();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error || 'Could not archive reservation.';
      this.showToast(msg, 'warning');
    }
  }

  public async deleteReservation(reservationId: number): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(
        `${this.apiBaseUrl}/api/reservations/${encodeURIComponent(String(reservationId))}`,
        { body: { audit_actor_id: this.auditActorUserId() } }
      ));
      this.showToast(`Reservation #${reservationId} deleted.`, 'success');
      await this.loadCashierReservations();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error || 'Could not delete reservation.';
      this.showToast(msg, 'warning');
    }
  }

  public async setProductAvailability(productId: number, isAvailable: number): Promise<void> {
    try {
      await firstValueFrom(
        this.http.patch(`${this.apiBaseUrl}/api/products/${encodeURIComponent(String(productId))}/availability`, {
          is_available: isAvailable,
          audit_actor_id: this.auditActorUserId()
        })
      );
      this.showToast(`Item marked as ${isAvailable ? 'Available' : 'Unavailable'}.`, 'success');
      await this.loadProductsFromAPI();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error || 'Failed to update availability.';
      this.showToast(msg, 'warning');
    }
  }

  public async adminSaveProductChanges(productId: number): Promise<void> {
    const item = this.menuItems().find(m => m.id === productId);
    if (!item) return;

    const newPrice = Number(this.getAdminPriceInput(productId));
    const newLimit = Math.max(1, Number(this.getAdminLimitInput(productId)) || 1);
    const newOptions = this.getAdminOptionsInput(productId)
      .split(',')
      .map(o => o.trim())
      .filter(Boolean);

    if (Number.isNaN(newPrice) || newPrice < 0) {
      this.showToast('Please enter a valid price.', 'warning');
      return;
    }

    try {
      await firstValueFrom(
        this.http.patch(`${this.apiBaseUrl}/api/products/${encodeURIComponent(String(productId))}`, {
          name: item.name,
          category_name: item.categoryName,
          description: item.desc,
          price: newPrice,
          is_available: item.isAvailable ? 1 : 0,
          options: newOptions,
          option_limit: newLimit,
          audit_actor_id: this.auditActorUserId()
        })
      );
      this.showToast(`Updated ${item.name} (₱${newPrice.toFixed(2)}).`, 'success');
      await this.loadProductsFromAPI();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error || 'Failed to save item changes.';
      this.showToast(msg, 'warning');
    }
  }

  public requestAdminProductDelete(productId: number): void {
    const item = this.menuItems().find(menuItem => menuItem.id === productId);
    if (!item) {
      this.showToast('Menu item not found. Please refresh the menu.', 'warning');
      return;
    }
    this.pendingDeleteProduct.set(item);
  }

  public cancelAdminProductDelete(): void {
    if (this.deletingAdminProductId() !== null) return;
    this.pendingDeleteProduct.set(null);
  }

  public async confirmAdminProductDelete(): Promise<void> {
    const item = this.pendingDeleteProduct();
    if (!item || this.deletingAdminProductId() !== null) return;

    this.deletingAdminProductId.set(item.id);
    try {
      await firstValueFrom(this.http.delete(
        `${this.apiBaseUrl}/api/products/${encodeURIComponent(String(item.id))}`,
        { body: { audit_actor_id: this.auditActorUserId() } }
      ));
      this.pendingDeleteProduct.set(null);
      this.showToast(`"${item.name}" deleted from the menu.`, 'success');
      await this.loadProductsFromAPI();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error || 'Failed to delete menu item.';
      this.showToast(msg, 'warning');
    } finally {
      this.deletingAdminProductId.set(null);
    }
  }

  public async handleAdminAddProduct(event: Event): Promise<void> {
    event.preventDefault();
    const name = this.adminNewName.trim();
    const category_name = this.adminNewCategory.trim() || 'Main Dish';
    const price = Number(this.adminNewPrice);
    const option_limit = Math.max(1, Number(this.adminNewOptionLimit) || 1);
    const description = this.adminNewDesc.trim();
    const options = this.adminNewOptions
      .split(',')
      .map(o => o.trim())
      .filter(Boolean);
    const imageData = this.adminNewImageData();

    if (!name || Number.isNaN(price) || price < 0) {
      this.showToast('Please enter a valid dish name and price.', 'warning');
      return;
    }

    try {
      await firstValueFrom(
        this.http.post(`${this.apiBaseUrl}/api/products`, {
          name,
          category_name,
          price,
          description,
          options,
          option_limit,
          is_available: 1,
          image_data: imageData,
          audit_actor_id: this.auditActorUserId()
        })
      );
      this.adminNewName = '';
      this.adminNewPrice = '';
      this.adminNewOptions = '';
      this.adminNewOptionLimit = '1';
      this.adminNewDesc = '';
      this.adminNewImageData.set(null);
      this.showToast(`Added "${name}" to ${category_name}${imageData ? ' with its picture' : ''}.`, 'success');
      await this.loadProductsFromAPI();
      this.switchAdminSection('menu');
    } catch (err: unknown) {
      const msg = (err as { error?: { error?: string } })?.error?.error || 'Failed to add dish.';
      this.showToast(msg, 'warning');
    }
  }

  public handleAdminDishImageSelection(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      this.showToast('Choose a JPG, PNG, or WebP image.', 'warning');
      input.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.showToast('The dish picture must be 5 MB or smaller.', 'warning');
      input.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        this.showToast('Could not read the selected dish picture.', 'warning');
        input.value = '';
        return;
      }
      this.adminNewImageData.set(reader.result);
    };
    reader.onerror = () => {
      this.showToast('Could not read the selected dish picture.', 'warning');
      input.value = '';
    };
    reader.readAsDataURL(file);
  }

  public removeAdminDishImage(input: HTMLInputElement): void {
    this.adminNewImageData.set(null);
    input.value = '';
  }

  public async lookupOrderCodeAndDisplay(rawCode: string): Promise<void> {
    const cleanCode = String(rawCode || '').trim();
    if (!cleanCode) {
      this.showToast('Please enter, upload, or scan an order code.', 'warning');
      return;
    }
    try {
      const data = await firstValueFrom(
        this.http.get<{ order?: KitchenOrder; error?: string }>(
          `${this.apiBaseUrl}/api/orders?code=${encodeURIComponent(cleanCode)}`
        )
      );
      if (!data.order) {
        this.showToast(data.error || `No order found for "${cleanCode}".`, 'warning');
        return;
      }
      this.matchedOrder.set(data.order);
      this.showToast(`Loaded order ${data.order.qr_code_hash || cleanCode}!`, 'success');
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error ||
        'Could not look up order from server.';
      this.showToast(msg, 'warning');
    }
  }

  public handleManualOrderLookup(): void {
    void this.lookupOrderCodeAndDisplay(this.manualOrderCode);
  }

  public handleQrImageUpload(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files && input.files[0];
    if (!file) return;
    if (!window.jsQR) {
      this.showToast('QR image scanner library failed to load.', 'warning');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = window.jsQR?.(imgData.data, imgData.width, imgData.height);
        if (decoded && decoded.data) {
          const codeVal = decoded.data.trim();
          this.manualOrderCode = codeVal;
          void this.lookupOrderCodeAndDisplay(codeVal);
        } else {
          this.showToast('Could not read QR from image. Try typing the order code manually.', 'warning');
        }
        input.value = '';
      };
      img.onerror = () => {
        this.showToast('Could not load uploaded image.', 'warning');
        input.value = '';
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  public async startQrCameraScanner(videoEl?: HTMLVideoElement, canvasEl?: HTMLCanvasElement): Promise<void> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.showToast('Camera is not supported in this browser. Upload QR photo or type code.', 'warning');
      return;
    }
    if (!window.jsQR) {
      this.showToast('QR scanner library not available.', 'warning');
      return;
    }

    this.stopQrCameraScanner();
    try {
      this.qrCameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' }
      });
      this.qrCameraActive.set(true);
      this.qrCameraStatus.set('Point camera at QR code...');

      setTimeout(async () => {
        const video = videoEl || (document.getElementById('qr-camera-video') as HTMLVideoElement | null);
        const canvas = canvasEl || (document.getElementById('qr-camera-canvas') as HTMLCanvasElement | null);
        if (!video || !canvas || !this.qrCameraStream) return;

        video.srcObject = this.qrCameraStream;
        await video.play();
        const ctx = canvas.getContext('2d');

        const scanTick = () => {
          if (!this.qrCameraStream) return;
          if (video.readyState === video.HAVE_ENOUGH_DATA && ctx) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const result = window.jsQR?.(frame.data, frame.width, frame.height);
            if (result && result.data) {
              const foundCode = result.data.trim();
              this.qrCameraStatus.set(`Scanned: ${foundCode}`);
              this.manualOrderCode = foundCode;
              this.stopQrCameraScanner();
              void this.lookupOrderCodeAndDisplay(foundCode);
              return;
            }
          }
          this.qrCameraRafId = requestAnimationFrame(scanTick);
        };
        this.qrCameraRafId = requestAnimationFrame(scanTick);
      }, 60);
    } catch {
      this.qrCameraActive.set(false);
      this.showToast('Unable to access camera. You can upload a QR image or type the code.', 'warning');
    }
  }

  public stopQrCameraScanner(): void {
    if (this.qrCameraRafId) {
      cancelAnimationFrame(this.qrCameraRafId);
      this.qrCameraRafId = null;
    }
    if (this.qrCameraStream) {
      this.qrCameraStream.getTracks().forEach(t => t.stop());
      this.qrCameraStream = null;
    }
    this.qrCameraActive.set(false);
  }

  public async archiveOrder(orderId: number, isArchived: number): Promise<void> {
    try {
      const data = await firstValueFrom(
        this.http.patch<{ order?: KitchenOrder; points_awarded_now?: number; error?: string }>(
          `${this.apiBaseUrl}/api/orders/${encodeURIComponent(String(orderId))}/archive`,
          { is_archived: isArchived ? 1 : 0, audit_actor_id: this.auditActorUserId() }
        )
      );
      const orderCode = data.order?.qr_code_hash || `MHK ${orderId}`;
      if (isArchived) {
        this.matchedOrder.set(null);
        this.manualOrderCode = '';
        const ptsMsg =
          Number(data.points_awarded_now) > 0
            ? ` (+${data.points_awarded_now} PTS awarded to customer!)`
            : '';
        this.showToast(`Order ${orderCode} archived.${ptsMsg}`, 'success');
      } else {
        if (data.order) this.matchedOrder.set(data.order);
        this.showToast(`Order ${orderCode} restored from archive.`, 'success');
      }
      await this.loadArchivedOrders();
    } catch (err: unknown) {
      const msg =
        (err as { error?: { error?: string } })?.error?.error ||
        'Failed to update order archive state.';
      this.showToast(msg, 'warning');
    }
  }

  public async deleteArchivedOrder(orderId: number): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(
        `${this.apiBaseUrl}/api/orders/${encodeURIComponent(String(orderId))}`,
        { body: { audit_actor_id: this.auditActorUserId() } }
      ));
      this.matchedOrder.set(null);
      this.showToast(`Order #${orderId} permanently deleted.`, 'success');
      await this.loadArchivedOrders();
    } catch (err: unknown) {
      const msg = (err as { error?: { error?: string } })?.error?.error || 'Failed to delete order.';
      this.showToast(msg, 'warning');
    }
  }

  public async loadArchivedOrders(): Promise<void> {
    const role = this.roleLower();
    if (role !== 'cashier' && role !== 'owner' && role !== 'admin') return;
    try {
      const rows = await firstValueFrom(
        this.http.get<KitchenOrder[]>(`${this.apiBaseUrl}/api/orders?archived=1`)
      );
      this.archivedOrders.set(Array.isArray(rows) ? rows : []);
    } catch (err) {
      console.error(err);
    }
  }

  // Logout
  public promptLogout(): void {
    this.logoutModalOpen.set(true);
  }

  public closeLogoutModal(): void {
    this.logoutModalOpen.set(false);
  }

  public confirmLogoutAction(): void {
    this.logoutModalOpen.set(false);
    this.stopQrCameraScanner();
    this.pendingStaffCurrentPassword = '';
    this.staffNewPassword = '';
    this.staffConfirmPassword = '';
    localStorage.removeItem('mrHungryUserSession');
    this.currentUser.set(null);
    this.userPointsBalance.set(0);
    this.userVouchers.set([]);
    this.selectedCartVoucherId.set(null);
    this.activeCart.set([]);
    this.matchedOrder.set(null);
    this.generatedStaffPassword.set(null);
    this.staffAccessCode = '';
    this.mobileCartOpen.set(false);
    this.showAuthChoiceScreen();
    this.showToast('You have been logged out.', 'info');
  }
}

