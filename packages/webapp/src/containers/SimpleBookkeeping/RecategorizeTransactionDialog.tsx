import {
  categorizeTransaction,
  createCashflowTransaction,
  deleteCashflowTransaction,
  fetchBankingTransactions,
  fetchCashflowTransaction,
  uncategorizeTransaction,
} from '@bigcapital/sdk-ts';
import {
  Button,
  Classes,
  Dialog,
  FormGroup,
  HTMLSelect,
  InputGroup,
  Intent,
  Spinner,
} from '@blueprintjs/core';
import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { formatCurrencyAmount } from './dateRanges';
import type { Account } from '@bigcapital/sdk-ts';
import { AppToaster } from '@/components';
import { ACCOUNT_TYPE } from '@/constants/accountTypes';
import { accountsKeys } from '@/hooks/query/accounts/query-keys';
import { invalidateBankingQueries } from '@/hooks/query/banking/invalidate-banking';
import { financialReportsKeys } from '@/hooks/query/FinancialReports/query-keys';
import { useApiFetcher } from '@/hooks/useRequest';

export interface RecategorizeTarget {
  referenceId: number;
  date: string;
  dateFormatted: string;
  accountId: number;
  accountName: string;
  description: string;
  amount: number;
  direction: 'in' | 'out';
}

interface RecategorizeTransactionDialogProps {
  target: RecategorizeTarget | null;
  accounts: Account[];
  currencyCode: string;
  onClose: () => void;
}

const OUT_TYPES = [
  { value: 'OtherExpense', label: 'Business Expense' },
  {
    value: 'TransferToAccount',
    label: 'Transfer / Credit Card Payment (not an expense)',
  },
  { value: 'OwnerDrawing', label: 'Owner Draw (personal withdrawal)' },
];

const IN_TYPES = [
  { value: 'OtherIncome', label: 'Business Income' },
  { value: 'TransferFromAccount', label: 'Transfer From Another Account' },
  {
    value: 'OwnerContribution',
    label: 'Owner Contribution (personal deposit)',
  },
];

function getAllowedAccountTypes(txType: string): string[] {
  switch (txType) {
    case 'OtherExpense':
      return [
        ACCOUNT_TYPE.EXPENSE,
        ACCOUNT_TYPE.COST_OF_GOODS_SOLD,
        ACCOUNT_TYPE.OTHER_EXPENSE,
      ];
    case 'OtherIncome':
      return [ACCOUNT_TYPE.INCOME, ACCOUNT_TYPE.OTHER_INCOME];
    case 'TransferToAccount':
    case 'TransferFromAccount':
      return [ACCOUNT_TYPE.BANK, ACCOUNT_TYPE.CASH, ACCOUNT_TYPE.CREDIT_CARD];
    case 'OwnerDrawing':
    case 'OwnerContribution':
      return [ACCOUNT_TYPE.EQUITY];
    default:
      return [
        ACCOUNT_TYPE.EXPENSE,
        ACCOUNT_TYPE.COST_OF_GOODS_SOLD,
        ACCOUNT_TYPE.OTHER_EXPENSE,
      ];
  }
}

export function stripNeedsReviewTag(text: string): string {
  return text.replace(/^\[NEEDS REVIEW\]\s*/i, '').trim();
}

export async function recategorizeCashflowEntry(params: {
  fetcherCamel: ReturnType<typeof useApiFetcher>;
  fetcherRaw: ReturnType<typeof useApiFetcher>;
  referenceId: number;
  newTransactionType: string;
  newCreditAccountId: number;
  newDescription: string;
}): Promise<void> {
  const {
    fetcherCamel,
    fetcherRaw,
    referenceId,
    newTransactionType,
    newCreditAccountId,
    newDescription,
  } = params;

  const detail = (await fetchCashflowTransaction(
    fetcherCamel,
    referenceId,
  )) as unknown as {
    id: number;
    date: string;
    amount: number;
    cashflowAccountId: number;
    creditAccountId: number;
    transactionType: string;
    description?: string;
    referenceNo?: string;
  };

  if (!detail?.cashflowAccountId) {
    throw new Error('Could not load the source bank/credit card account.');
  }

  // Look up whether this cashflow transaction is linked to an imported/Plaid bank feed line
  let uncategorizedId: number | null = null;
  for (let page = 1; page <= 5; page += 1) {
    const listRes = (await fetchBankingTransactions(fetcherCamel, {
      accountId: detail.cashflowAccountId,
      page,
      pageSize: 100,
    })) as unknown as {
      transactions?: Array<{
        referenceId?: number;
        uncategorizedTransactionId?: number | null;
      }>;
      data?: Array<{
        referenceId?: number;
        uncategorizedTransactionId?: number | null;
      }>;
    };
    const rows = listRes.transactions ?? listRes.data ?? [];
    const match = rows.find((r) => Number(r.referenceId) === referenceId);
    if (match) {
      uncategorizedId = match.uncategorizedTransactionId ?? null;
      break;
    }
    if (rows.length < 100) break;
  }

  const dateStr = String(detail.date).slice(0, 10);

  if (uncategorizedId) {
    // Official bank-feed flow: uncategorize then re-categorize (preserves Plaid link!)
    await uncategorizeTransaction(fetcherRaw, uncategorizedId);
    await categorizeTransaction(fetcherRaw, uncategorizedId, {
      transactionType: newTransactionType,
      creditAccountId: newCreditAccountId,
      date: dateStr,
      description: newDescription,
      ...(detail.referenceNo ? { referenceNo: detail.referenceNo } : {}),
    } as any);
  } else {
    // Standalone manual cashflow transaction
    await deleteCashflowTransaction(fetcherRaw, referenceId);
    await createCashflowTransaction(fetcherRaw, {
      cashflowAccountId: detail.cashflowAccountId,
      creditAccountId: newCreditAccountId,
      transactionType: newTransactionType,
      date: dateStr,
      amount: Math.abs(Number(detail.amount)),
      description: newDescription,
      ...(detail.referenceNo ? { referenceNo: detail.referenceNo } : {}),
      publish: true,
    } as any);
  }
}

export function RecategorizeTransactionDialog({
  target,
  accounts,
  currencyCode,
  onClose,
}: RecategorizeTransactionDialogProps) {
  const fetcherCamel = useApiFetcher({ enableCamelCaseTransform: true });
  const fetcherRaw = useApiFetcher();
  const queryClient = useQueryClient();

  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankAccountId, setBankAccountId] = useState<number | null>(null);
  const [transactionType, setTransactionType] = useState('OtherExpense');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [description, setDescription] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setErrorMessage(null);
    setDescription(stripNeedsReviewTag(target.description));
    setSelectedAccountId(String(target.accountId));
    setTransactionType(
      target.direction === 'in' ? 'OtherIncome' : 'OtherExpense',
    );
    setIsLoadingDetail(true);

    fetchCashflowTransaction(fetcherCamel, target.referenceId)
      .then((res) => {
        if (cancelled) return;
        const det = res as unknown as {
          cashflowAccountId?: number;
          creditAccountId?: number;
          transactionType?: string;
          description?: string;
        };
        if (det.transactionType) setTransactionType(det.transactionType);
        if (det.creditAccountId)
          setSelectedAccountId(String(det.creditAccountId));
        if (det.description)
          setDescription(stripNeedsReviewTag(det.description));
        if (det.cashflowAccountId) {
          setBankAccountId(det.cashflowAccountId);
          const found = accounts.find((a) => a.id === det.cashflowAccountId);
          setBankAccountName(
            found?.name || `Account #${det.cashflowAccountId}`,
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMessage('Could not load transaction details.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target, accounts, fetcherCamel]);

  const typeOptions = target?.direction === 'in' ? IN_TYPES : OUT_TYPES;

  const filteredAccounts = useMemo(() => {
    const allowed = getAllowedAccountTypes(transactionType);
    return accounts
      .filter(
        (acc) =>
          acc.active &&
          allowed.includes(acc.accountType ?? '') &&
          acc.id !== bankAccountId,
      )
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [accounts, transactionType, bankAccountId]);

  useEffect(() => {
    if (
      filteredAccounts.length > 0 &&
      !filteredAccounts.some((a) => String(a.id) === selectedAccountId)
    ) {
      setSelectedAccountId(String(filteredAccounts[0].id));
    }
  }, [filteredAccounts, selectedAccountId]);

  const handleSave = async () => {
    if (!target || !selectedAccountId) return;
    setIsSaving(true);
    setErrorMessage(null);

    try {
      await recategorizeCashflowEntry({
        fetcherCamel,
        fetcherRaw,
        referenceId: target.referenceId,
        newTransactionType: transactionType,
        newCreditAccountId: Number(selectedAccountId),
        newDescription: stripNeedsReviewTag(description) || target.description,
      });

      invalidateBankingQueries(queryClient);
      queryClient.invalidateQueries({ queryKey: financialReportsKeys.all() });
      queryClient.invalidateQueries({ queryKey: accountsKeys.all() });

      AppToaster.show({
        message:
          'Category updated! Your AI Bookkeeper will learn this choice on its next run.',
        intent: Intent.SUCCESS,
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'Could not update the category. Please try again.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      isOpen={Boolean(target)}
      onClose={isSaving ? undefined : onClose}
      title="Change Category"
      icon="tag"
      style={{ width: 480, maxWidth: '94vw' }}
    >
      <div className={Classes.DIALOG_BODY}>
        {target && (
          <SummaryBox>
            <div>
              <strong>{target.dateFormatted}</strong>
              {bankAccountName ? ` · ${bankAccountName}` : ''}
            </div>
            <strong>{formatCurrencyAmount(target.amount, currencyCode)}</strong>
          </SummaryBox>
        )}

        {isLoadingDetail ? (
          <SpinnerWrap>
            <Spinner size={24} />
          </SpinnerWrap>
        ) : (
          <>
            <FormGroup
              label="What kind of transaction is this?"
              helperText="Use Transfer for credit card payoffs or moving money between your own accounts."
            >
              <HTMLSelect
                fill={true}
                value={transactionType}
                onChange={(e) => setTransactionType(e.target.value)}
              >
                {typeOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </HTMLSelect>
            </FormGroup>

            <FormGroup
              label={
                transactionType.startsWith('Transfer')
                  ? 'Destination / Source Account'
                  : 'Category'
              }
            >
              <HTMLSelect
                fill={true}
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
              >
                {filteredAccounts.map((acc) => (
                  <option key={acc.id} value={String(acc.id)}>
                    {acc.name}
                  </option>
                ))}
              </HTMLSelect>
            </FormGroup>

            <FormGroup
              label="Description"
              helperText="Saving removes the [NEEDS REVIEW] tag and teaches your AI Bookkeeper."
            >
              <InputGroup
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Vendor or note..."
              />
            </FormGroup>

            {errorMessage && <ErrorText>{errorMessage}</ErrorText>}
          </>
        )}
      </div>

      <div className={Classes.DIALOG_FOOTER}>
        <div className={Classes.DIALOG_FOOTER_ACTIONS}>
          <Button text="Cancel" onClick={onClose} disabled={isSaving} />
          <Button
            intent={Intent.PRIMARY}
            text="Save Category"
            loading={isSaving}
            disabled={isLoadingDetail || !selectedAccountId}
            onClick={handleSave}
          />
        </div>
      </div>
    </Dialog>
  );
}

const SummaryBox = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 12px;
  border-radius: 6px;
  background: rgba(45, 114, 210, 0.08);
  margin-bottom: 14px;
  font-size: 13.5px;
`;

const SpinnerWrap = styled.div`
  display: flex;
  justify-content: center;
  padding: 28px 0;
`;

const ErrorText = styled.div`
  color: #cd4246;
  font-size: 12.5px;
  margin-top: 8px;
`;
