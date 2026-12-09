import intl from 'react-intl-universal';
import { useAbilitiesFilter, useSimpleMode } from '../hooks';
import {
  AbilitySubject,
  CashflowAction,
  SaleInvoiceAction,
  CustomerAction,
  VendorAction,
  ManualJournalAction,
  ExpenseAction,
} from './abilityOption';
import { DialogsName } from './dialogs';
import type { QuickNewActionOption } from './types';

export const getSimpleQuickNewActions = (): QuickNewActionOption[] => [
  {
    path: 'cashflow-accounts',
    name: 'Import / Review Bank & Card Feed',
    label: 'Categorize',
    permission: {
      subject: AbilitySubject.Cashflow,
      ability: CashflowAction.View,
    },
  },
  {
    dialogName: DialogsName.MoneyInForm,
    dialogPayload: { account_type: 'other_income' },
    name: 'Record Income (Deposit / Resova)',
    label: 'Money In',
    permission: {
      subject: AbilitySubject.Cashflow,
      ability: CashflowAction.Create,
    },
  },
  {
    path: 'expenses/new',
    name: 'Record Expense',
    label: 'Spending',
    permission: {
      subject: AbilitySubject.Expense,
      ability: ExpenseAction.Create,
    },
  },
  {
    dialogName: DialogsName.MoneyOutForm,
    dialogPayload: { account_type: 'transfer_to_account' },
    name: 'Transfer / Credit Card Payment',
    label: 'Transfer',
    permission: {
      subject: AbilitySubject.Cashflow,
      ability: CashflowAction.Create,
    },
  },
  {
    path: 'vendors/new',
    name: 'Add Vendor',
    permission: {
      subject: AbilitySubject.Vendor,
      ability: VendorAction.Create,
    },
  },
];

export const getQuickNewActions = (): QuickNewActionOption[] => [
  {
    path: 'invoices/new',
    name: intl.get('sale_invoice'),
    permission: {
      subject: AbilitySubject.Invoice,
      ability: SaleInvoiceAction.Create,
    },
  },
  {
    path: 'bills/new',
    name: intl.get('purchase_invoice'),
    permission: {
      subject: AbilitySubject.Invoice,
      ability: SaleInvoiceAction.Create,
    },
  },
  {
    path: 'make-journal-entry',
    name: intl.get('manual_journal'),
    permission: {
      subject: AbilitySubject.ManualJournal,
      ability: ManualJournalAction.Create,
    },
  },
  {
    path: 'expenses/new',
    name: intl.get('expense'),
    permission: {
      subject: AbilitySubject.Expense,
      ability: ExpenseAction.Create,
    },
  },
  {
    path: 'customers/new',
    name: intl.get('customer'),
    permission: {
      subject: AbilitySubject.Customer,
      ability: CustomerAction.Create,
    },
  },
  {
    path: 'vendors/new',
    name: intl.get('vendor'),
    permission: {
      subject: AbilitySubject.Vendor,
      ability: VendorAction.Create,
    },
  },
];

/**
 * Retrieve the dashboard quick new menu items.
 */
export const useGetQuickNewMenu = () => {
  const { simpleMode } = useSimpleMode();
  const quickNewMenu = simpleMode
    ? getSimpleQuickNewActions()
    : getQuickNewActions();
  const abilitiesFilter = useAbilitiesFilter();

  return abilitiesFilter(quickNewMenu);
};
