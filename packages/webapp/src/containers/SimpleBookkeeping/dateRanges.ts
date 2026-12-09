import moment from 'moment';

export type SimplePeriodKey =
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_year'
  | 'last_12_months'
  | 'last_year';

export interface SimplePeriodOption {
  key: SimplePeriodKey;
  label: string;
  shortLabel: string;
}

export const SIMPLE_PERIOD_OPTIONS: SimplePeriodOption[] = [
  { key: 'this_year', label: 'This Year', shortLabel: 'This Year' },
  {
    key: 'last_12_months',
    label: 'Last 12 Months',
    shortLabel: 'Last 12 Mo',
  },
  { key: 'this_quarter', label: 'This Quarter', shortLabel: 'This Qtr' },
  { key: 'this_month', label: 'This Month', shortLabel: 'This Month' },
  { key: 'last_month', label: 'Last Month', shortLabel: 'Last Month' },
  { key: 'last_year', label: 'Last Year', shortLabel: 'Last Year' },
];

export function isSimplePeriodKey(value: unknown): value is SimplePeriodKey {
  return SIMPLE_PERIOD_OPTIONS.some((opt) => opt.key === value);
}

export function getSimplePeriodDateRange(period: SimplePeriodKey): {
  fromDate: string;
  toDate: string;
  label: string;
  formattedRange: string;
} {
  const now = moment();
  let start = now.clone().startOf('year');
  let end = now.clone();

  switch (period) {
    case 'this_month':
      start = now.clone().startOf('month');
      end = now.clone().endOf('month');
      break;
    case 'last_month':
      start = now.clone().subtract(1, 'month').startOf('month');
      end = now.clone().subtract(1, 'month').endOf('month');
      break;
    case 'this_quarter':
      start = now.clone().startOf('quarter');
      end = now.clone().endOf('quarter');
      break;
    case 'last_12_months':
      start = now.clone().subtract(11, 'months').startOf('month');
      end = now.clone().endOf('month');
      break;
    case 'last_year':
      start = now.clone().subtract(1, 'year').startOf('year');
      end = now.clone().subtract(1, 'year').endOf('year');
      break;
    case 'this_year':
    default:
      start = now.clone().startOf('year');
      end = now.clone().endOf('month');
      break;
  }

  const option =
    SIMPLE_PERIOD_OPTIONS.find((opt) => opt.key === period) ??
    SIMPLE_PERIOD_OPTIONS[0];

  return {
    fromDate: start.format('YYYY-MM-DD'),
    toDate: end.format('YYYY-MM-DD'),
    label: option.label,
    formattedRange: `${start.format('MMM D, YYYY')} – ${end.format('MMM D, YYYY')}`,
  };
}

export function formatCurrencyAmount(
  amount: number,
  currencyCode = 'USD',
  compact = false,
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currencyCode || 'USD',
      ...(compact
        ? { notation: 'compact', maximumFractionDigits: 1 }
        : { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    }).format(safeAmount);
  } catch {
    const sign = safeAmount < 0 ? '-' : '';
    const abs = Math.abs(safeAmount).toFixed(2);
    return `${sign}$${abs}`;
  }
}
