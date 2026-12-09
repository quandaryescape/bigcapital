import {
  Button,
  ButtonGroup,
  Classes,
  HTMLSelect,
  Icon as BlueprintIcon,
  InputGroup,
  Intent,
  NonIdealState,
  Position,
  Spinner,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import { useQueryClient } from '@tanstack/react-query';
import moment from 'moment';
import React, { useEffect, useMemo, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import styled from 'styled-components';
import {
  formatCurrencyAmount,
  getSimplePeriodDateRange,
  isSimplePeriodKey,
  SIMPLE_PERIOD_OPTIONS,
  SimplePeriodKey,
} from './dateRanges';
import {
  recategorizeCashflowEntry,
  RecategorizeTarget,
  RecategorizeTransactionDialog,
  stripNeedsReviewTag,
} from './RecategorizeTransactionDialog';
import type { Account } from '@bigcapital/sdk-ts';
import { AppToaster } from '@/components';
import { DashboardInsider } from '@/components/Dashboard';
import { ACCOUNT_TYPE } from '@/constants/accountTypes';
import { NS } from '@/constants/classes';
import { DialogsName } from '@/constants/dialogs';
import { useAccounts } from '@/hooks/query/accounts';
import { accountsKeys } from '@/hooks/query/accounts/query-keys';
import { invalidateBankingQueries } from '@/hooks/query/banking/invalidate-banking';
import { useGeneralLedgerJson } from '@/hooks/query/FinancialReports';
import { financialReportsKeys } from '@/hooks/query/FinancialReports/query-keys';
import { useCurrentOrganizationBaseCurrency } from '@/hooks/query/organization';
import {
  AccountingBasis,
  useCurrentOrganizationAccountingBasis,
} from '@/hooks/query/settings';
import { useDialogActions } from '@/hooks/state';
import { useApiFetcher } from '@/hooks/useRequest';

export type LedgerFlowMode = 'income' | 'spending';

interface GeneralLedgerEntryNode {
  id?: number;
  date?: string;
  dateFormatted?: string;
  referenceType?: string;
  referenceId?: number;
  transactionNumber?: string;
  transactionTypeFormatted?: string;
  contactName?: string;
  transactionType?: string;
  note?: string;
  amount?: number;
  formattedAmount?: string;
}

interface GeneralLedgerAccountNode {
  id: number;
  name: string;
  code?: string;
  transactions?: GeneralLedgerEntryNode[];
  children?: GeneralLedgerAccountNode[];
}

interface FlattenedTransaction {
  key: string;
  date: string;
  dateFormatted: string;
  accountId: number;
  accountName: string;
  description: string;
  contactName: string;
  referenceNumber: string;
  sourceLabel: string;
  referenceType: string;
  referenceId?: number;
  amount: number;
}

interface CategorySummary {
  accountId: number;
  accountName: string;
  total: number;
  count: number;
}

const INCOME_ACCOUNT_TYPES: string[] = [
  ACCOUNT_TYPE.INCOME,
  ACCOUNT_TYPE.OTHER_INCOME,
];

const SPENDING_ACCOUNT_TYPES: string[] = [
  ACCOUNT_TYPE.EXPENSE,
  ACCOUNT_TYPE.COST_OF_GOODS_SOLD,
  ACCOUNT_TYPE.OTHER_EXPENSE,
];

function getPlainSourceLabel(
  referenceType?: string,
  formatted?: string,
): string {
  switch (referenceType) {
    case 'Expense':
      return 'Expense Entry';
    case 'ManualJournal':
      return 'Journal / Import';
    case 'OtherIncome':
    case 'OwnerContribution':
      return 'Bank Deposit';
    case 'OtherExpense':
    case 'OwnerDrawing':
      return 'Bank / Card Spend';
    case 'SaleReceipt':
      return 'Sales Receipt';
    case 'SaleInvoice':
      return 'Invoice';
    case 'Bill':
      return 'Bill';
    default:
      return formatted || referenceType || 'Transaction';
  }
}

function getEditRouteForTransaction(tx: FlattenedTransaction): string | null {
  if (!tx.referenceId) return null;
  switch (tx.referenceType) {
    case 'Expense':
      return `/expenses/${tx.referenceId}/edit`;
    case 'ManualJournal':
      return `/manual-journals/${tx.referenceId}/edit`;
    case 'SaleReceipt':
      return `/receipts/${tx.referenceId}/edit`;
    case 'SaleInvoice':
      return `/invoices/${tx.referenceId}/edit`;
    case 'Bill':
      return `/bills/${tx.referenceId}/edit`;
    default:
      return null;
  }
}

function collectLedgerAccounts(
  nodes: GeneralLedgerAccountNode[] | undefined,
): GeneralLedgerAccountNode[] {
  if (!Array.isArray(nodes)) return [];
  const result: GeneralLedgerAccountNode[] = [];
  const walk = (list: GeneralLedgerAccountNode[]) => {
    for (const node of list) {
      result.push(node);
      if (Array.isArray(node.children) && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}

interface LedgerFlowPageProps {
  mode: LedgerFlowMode;
}

export function LedgerFlowPage({ mode }: LedgerFlowPageProps) {
  const history = useHistory();
  const location = useLocation();
  const { openDialog } = useDialogActions();
  const queryClient = useQueryClient();
  const fetcherCamel = useApiFetcher({ enableCamelCaseTransform: true });
  const fetcherRaw = useApiFetcher();
  const baseCurrency = useCurrentOrganizationBaseCurrency() || 'USD';
  const orgBasis = useCurrentOrganizationAccountingBasis();

  const [recategorizeTarget, setRecategorizeTarget] =
    useState<RecategorizeTarget | null>(null);
  const [approvingId, setApprovingId] = useState<number | null>(null);

  const urlParams = useMemo(
    () => new URLSearchParams(location.search),
    [location.search],
  );

  const initialPeriodParam = urlParams.get('period');
  const initialCategoryParam = urlParams.get('category');
  const initialSearchParam = urlParams.get('search');

  const [period, setPeriod] = useState<SimplePeriodKey>(
    isSimplePeriodKey(initialPeriodParam) ? initialPeriodParam : 'this_year',
  );
  const [basis, setBasis] = useState<AccountingBasis | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    initialCategoryParam || 'all',
  );
  const [searchQuery, setSearchQuery] = useState(initialSearchParam || '');
  const [sortOrder, setSortOrder] = useState<
    'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'
  >('date_desc');

  useEffect(() => {
    if (isSimplePeriodKey(initialPeriodParam)) {
      setPeriod(initialPeriodParam);
    }
    if (initialCategoryParam) {
      setSelectedCategoryId(initialCategoryParam);
    }
    if (initialSearchParam !== null) {
      setSearchQuery(initialSearchParam);
    }
  }, [initialPeriodParam, initialCategoryParam, initialSearchParam]);

  const effectiveBasis: AccountingBasis = basis ?? orgBasis;
  const dateRange = useMemo(() => getSimplePeriodDateRange(period), [period]);

  const { data: allAccounts = [], isLoading: isAccountsLoading } =
    useAccounts();

  const matchingAccounts = useMemo(() => {
    const allowedTypes =
      mode === 'income' ? INCOME_ACCOUNT_TYPES : SPENDING_ACCOUNT_TYPES;
    return (allAccounts as Account[]).filter((acc) =>
      allowedTypes.includes(acc.accountType ?? ''),
    );
  }, [allAccounts, mode]);

  const matchingAccountIds = useMemo(
    () => matchingAccounts.map((acc) => acc.id),
    [matchingAccounts],
  );

  const ledgerQuery = useMemo(
    () => ({
      fromDate: dateRange.fromDate,
      toDate: dateRange.toDate,
      basis: effectiveBasis,
      noneTransactions: true,
      accountsIds: matchingAccountIds,
    }),
    [dateRange.fromDate, dateRange.toDate, effectiveBasis, matchingAccountIds],
  );

  const {
    data: ledgerResponse,
    isLoading: isLedgerLoading,
    isFetching: isLedgerFetching,
  } = useGeneralLedgerJson(ledgerQuery as any, {
    enabled: matchingAccountIds.length > 0,
    placeholderData: (prev) => prev,
  });

  const { allTransactions, categorySummaries, grandTotal } = useMemo(() => {
    const rawData = (ledgerResponse as { data?: GeneralLedgerAccountNode[] })
      ?.data;
    const flatNodes = collectLedgerAccounts(rawData);
    const txs: FlattenedTransaction[] = [];
    const byCategory = new Map<number, CategorySummary>();

    for (const accNode of flatNodes) {
      const nodeTxs = Array.isArray(accNode.transactions)
        ? accNode.transactions
        : [];
      for (let i = 0; i < nodeTxs.length; i += 1) {
        const tx = nodeTxs[i];
        const amount = Number(tx.amount ?? 0);
        const dateStr = tx.date ? moment(tx.date).format('YYYY-MM-DD') : '';
        const formattedDate =
          tx.dateFormatted ||
          (dateStr ? moment(dateStr).format('MMM D, YYYY') : '—');
        const desc =
          tx.note?.trim() ||
          tx.contactName?.trim() ||
          getPlainSourceLabel(tx.referenceType, tx.transactionTypeFormatted);

        txs.push({
          key: `${accNode.id}-${tx.id ?? i}-${tx.referenceId ?? ''}`,
          date: dateStr,
          dateFormatted: formattedDate,
          accountId: accNode.id,
          accountName: accNode.name,
          description: desc,
          contactName: tx.contactName?.trim() || '',
          referenceNumber: tx.transactionNumber?.trim() || '',
          sourceLabel: getPlainSourceLabel(
            tx.referenceType,
            tx.transactionTypeFormatted,
          ),
          referenceType: tx.referenceType || tx.transactionType || '',
          referenceId: tx.referenceId,
          amount,
        });

        const existing = byCategory.get(accNode.id);
        if (existing) {
          existing.total += amount;
          existing.count += 1;
        } else {
          byCategory.set(accNode.id, {
            accountId: accNode.id,
            accountName: accNode.name,
            total: amount,
            count: 1,
          });
        }
      }
    }

    const summaries = Array.from(byCategory.values()).sort(
      (a, b) => Math.abs(b.total) - Math.abs(a.total),
    );
    const total = summaries.reduce((sum, cat) => sum + cat.total, 0);

    return {
      allTransactions: txs,
      categorySummaries: summaries,
      grandTotal: total,
    };
  }, [ledgerResponse]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allTransactions.filter((tx) => {
      if (
        selectedCategoryId !== 'all' &&
        String(tx.accountId) !== selectedCategoryId
      ) {
        return false;
      }
      if (!q) return true;
      return (
        tx.description.toLowerCase().includes(q) ||
        tx.accountName.toLowerCase().includes(q) ||
        tx.contactName.toLowerCase().includes(q) ||
        tx.referenceNumber.toLowerCase().includes(q) ||
        tx.sourceLabel.toLowerCase().includes(q) ||
        String(tx.amount).includes(q)
      );
    });

    return [...list].sort((a, b) => {
      switch (sortOrder) {
        case 'date_asc':
          return a.date.localeCompare(b.date);
        case 'amount_desc':
          return b.amount - a.amount;
        case 'amount_asc':
          return a.amount - b.amount;
        case 'date_desc':
        default:
          return b.date.localeCompare(a.date);
      }
    });
  }, [allTransactions, selectedCategoryId, searchQuery, sortOrder]);

  const filteredTotal = useMemo(
    () => filteredTransactions.reduce((sum, tx) => sum + tx.amount, 0),
    [filteredTransactions],
  );

  const topCategory = categorySummaries[0];
  const monthsInRange = Math.max(
    1,
    moment(dateRange.toDate).diff(moment(dateRange.fromDate), 'months', true),
  );
  const monthlyAverage = grandTotal / Math.max(1, Math.round(monthsInRange));

  const isLoading =
    isAccountsLoading || (matchingAccountIds.length > 0 && isLedgerLoading);

  const isIncome = mode === 'income';
  const pageTitle = isIncome ? 'Income' : 'Spending';
  const pageSubtitle = isIncome
    ? 'All money coming into your business — Resova payouts, card deposits, cash, and imported history.'
    : 'All money going out of your business — credit card purchases, bank charges, bills, and imported history.';
  const tooltipHint = isIncome
    ? 'This automatically combines categorized bank deposits, Resova payouts, manual income entries, and imported Wave transactions.'
    : 'This automatically combines categorized credit card & bank spending, expense entries, and imported Wave transactions.';

  const handleRecordIncome = () => {
    openDialog(DialogsName.MoneyInForm, { account_type: 'other_income' });
  };

  const handleRecordTransfer = () => {
    openDialog(DialogsName.MoneyOutForm, {
      account_type: 'transfer_to_account',
    });
  };

  const handleQuickApprove = async (tx: FlattenedTransaction) => {
    if (!tx.referenceId || tx.referenceType !== 'CashflowTransaction') return;
    setApprovingId(tx.referenceId);
    try {
      await recategorizeCashflowEntry({
        fetcherCamel,
        fetcherRaw,
        referenceId: tx.referenceId,
        newTransactionType: isIncome ? 'OtherIncome' : 'OtherExpense',
        newCreditAccountId: tx.accountId,
        newDescription: stripNeedsReviewTag(tx.description),
      });
      invalidateBankingQueries(queryClient);
      queryClient.invalidateQueries({ queryKey: financialReportsKeys.all() });
      queryClient.invalidateQueries({ queryKey: accountsKeys.all() });
      AppToaster.show({
        message: 'Approved! Your AI Bookkeeper will learn this category.',
        intent: Intent.SUCCESS,
      });
    } catch (err: any) {
      AppToaster.show({
        message: err?.message || 'Could not approve transaction.',
        intent: Intent.DANGER,
      });
    } finally {
      setApprovingId(null);
    }
  };

  return (
    <DashboardInsider name={`simple-${mode}`}>
      <PageContainer>
        <HeaderRow>
          <div>
            <TitleLine>
              <PageTitle>{pageTitle}</PageTitle>
              <Tooltip content={tooltipHint} position={Position.RIGHT}>
                <InfoBadge>
                  <BlueprintIcon icon="info-sign" size={14} />
                </InfoBadge>
              </Tooltip>
              {isLedgerFetching && !isLoading && <Spinner size={16} />}
            </TitleLine>
            <PageSubtitle>{pageSubtitle}</PageSubtitle>
          </div>

          <HeaderActions>
            <Tooltip
              content="Import CSV statements or review & categorize bank and credit card transactions"
              position={Position.BOTTOM}
            >
              <Button
                intent={Intent.PRIMARY}
                icon="bank-account"
                text="Banks & Credit Cards"
                onClick={() => history.push('/cashflow-accounts')}
              />
            </Tooltip>

            {isIncome ? (
              <Tooltip
                content="Manually log a deposit or Resova payout"
                position={Position.BOTTOM}
              >
                <Button
                  icon="plus"
                  text="Record Income"
                  onClick={handleRecordIncome}
                />
              </Tooltip>
            ) : (
              <>
                <Tooltip
                  content="Manually record a receipt or business purchase"
                  position={Position.BOTTOM}
                >
                  <Button
                    icon="plus"
                    text="Record Expense"
                    onClick={() => history.push('/expenses/new')}
                  />
                </Tooltip>
                <Tooltip
                  content="Paying off a credit card from checking? Record it as a transfer so it isn't double-counted as an expense."
                  position={Position.BOTTOM}
                >
                  <Button
                    icon="swap-horizontal"
                    text="Pay Credit Card"
                    onClick={handleRecordTransfer}
                  />
                </Tooltip>
              </>
            )}
          </HeaderActions>
        </HeaderRow>

        <ControlsBar>
          <PeriodButtons>
            {SIMPLE_PERIOD_OPTIONS.map((opt) => (
              <Button
                key={opt.key}
                small={true}
                active={period === opt.key}
                intent={period === opt.key ? Intent.PRIMARY : Intent.NONE}
                minimal={period !== opt.key}
                text={opt.shortLabel}
                onClick={() => setPeriod(opt.key)}
              />
            ))}
          </PeriodButtons>

          <RightControls>
            <Tooltip
              content="Cash counts money when it hits your bank/card. Accrual counts when a sale or bill is dated."
              position={Position.BOTTOM}
            >
              <ButtonGroup minimal={false}>
                <Button
                  small={true}
                  active={effectiveBasis === 'cash'}
                  onClick={() => setBasis('cash')}
                  text="Cash"
                />
                <Button
                  small={true}
                  active={effectiveBasis === 'accrual'}
                  onClick={() => setBasis('accrual')}
                  text="Accrual"
                />
              </ButtonGroup>
            </Tooltip>
            <DateRangeLabel>{dateRange.formattedRange}</DateRangeLabel>
          </RightControls>
        </ControlsBar>

        <KpiGrid>
          <KpiCard $accent={isIncome ? 'green' : 'red'}>
            <KpiLabel>
              {isIncome ? 'Total Money In' : 'Total Money Out'} (
              {dateRange.label})
            </KpiLabel>
            <KpiValue $accent={isIncome ? 'green' : 'red'}>
              {formatCurrencyAmount(grandTotal, baseCurrency)}
            </KpiValue>
            <KpiSub>
              {allTransactions.length}{' '}
              {allTransactions.length === 1 ? 'transaction' : 'transactions'}
            </KpiSub>
          </KpiCard>

          <KpiCard>
            <KpiLabel>Monthly Average</KpiLabel>
            <KpiValue>
              {formatCurrencyAmount(monthlyAverage, baseCurrency)}
            </KpiValue>
            <KpiSub>Avg per month in selected period</KpiSub>
          </KpiCard>

          <KpiCard>
            <KpiLabel>
              {isIncome ? 'Top Income Category' : 'Biggest Spending Category'}
            </KpiLabel>
            <KpiValue style={{ fontSize: 18 }}>
              {topCategory ? topCategory.accountName : '—'}
            </KpiValue>
            <KpiSub>
              {topCategory
                ? `${formatCurrencyAmount(topCategory.total, baseCurrency)} (${topCategory.count} items)`
                : 'No activity in this period'}
            </KpiSub>
          </KpiCard>
        </KpiGrid>

        {categorySummaries.length > 0 && (
          <CategoryPillsWrap>
            <CategoryPill
              $active={selectedCategoryId === 'all'}
              onClick={() => setSelectedCategoryId('all')}
            >
              <span>All Categories</span>
              <strong>{formatCurrencyAmount(grandTotal, baseCurrency)}</strong>
            </CategoryPill>
            {categorySummaries.map((cat) => (
              <CategoryPill
                key={cat.accountId}
                $active={selectedCategoryId === String(cat.accountId)}
                onClick={() =>
                  setSelectedCategoryId(
                    selectedCategoryId === String(cat.accountId)
                      ? 'all'
                      : String(cat.accountId),
                  )
                }
              >
                <span>{cat.accountName}</span>
                <strong>{formatCurrencyAmount(cat.total, baseCurrency)}</strong>
              </CategoryPill>
            ))}
          </CategoryPillsWrap>
        )}

        <TableCard>
          <TableToolbar>
            <InputGroup
              leftIcon="search"
              placeholder={
                isIncome
                  ? 'Search deposits, notes, categories...'
                  : 'Search vendors, credit card charges, categories...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              rightElement={
                searchQuery ? (
                  <Button
                    minimal={true}
                    icon="cross"
                    onClick={() => setSearchQuery('')}
                  />
                ) : undefined
              }
              style={{ minWidth: 260, flex: 1, maxWidth: 420 }}
            />

            <ToolbarFilters>
              <HTMLSelect
                value={selectedCategoryId}
                onChange={(e) => setSelectedCategoryId(e.target.value)}
              >
                <option value="all">
                  All {isIncome ? 'Income' : 'Spending'} Categories (
                  {matchingAccounts.length})
                </option>
                {matchingAccounts.map((acc) => (
                  <option key={acc.id} value={String(acc.id)}>
                    {acc.name}
                  </option>
                ))}
              </HTMLSelect>

              <HTMLSelect
                value={sortOrder}
                onChange={(e) =>
                  setSortOrder(
                    e.target.value as
                      | 'date_desc'
                      | 'date_asc'
                      | 'amount_desc'
                      | 'amount_asc',
                  )
                }
              >
                <option value="date_desc">Newest First</option>
                <option value="date_asc">Oldest First</option>
                <option value="amount_desc">Largest Amount</option>
                <option value="amount_asc">Smallest Amount</option>
              </HTMLSelect>
            </ToolbarFilters>
          </TableToolbar>

          {isLoading ? (
            <LoadingWrap>
              <Spinner size={28} />
              <span>Loading your {pageTitle.toLowerCase()}...</span>
            </LoadingWrap>
          ) : filteredTransactions.length === 0 ? (
            <EmptyWrap>
              <NonIdealState
                icon={isIncome ? 'trending-up' : 'shopping-cart'}
                title={`No ${pageTitle.toLowerCase()} found for ${dateRange.label}`}
                description={
                  searchQuery || selectedCategoryId !== 'all'
                    ? 'Try clearing your search filter or picking a wider date range.'
                    : isIncome
                      ? 'Import your bank statement and categorize deposits, or click "Record Income" to add a payout.'
                      : 'Import your bank/credit card statements and categorize charges, or click "Record Expense".'
                }
                action={
                  <Button
                    intent={Intent.PRIMARY}
                    text="Go to Banks & Credit Cards"
                    onClick={() => history.push('/cashflow-accounts')}
                  />
                }
              />
            </EmptyWrap>
          ) : (
            <>
              <TableScroll>
                <StyledTable>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Category</th>
                      <th>Description / Payee</th>
                      <th>Source</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTransactions.map((tx) => {
                      const editRoute = getEditRouteForTransaction(tx);
                      const isCashflowTx =
                        tx.referenceType === 'CashflowTransaction' &&
                        Boolean(tx.referenceId);
                      const isFlagged = /^\[NEEDS REVIEW\]/i.test(
                        tx.description,
                      );
                      return (
                        <tr key={tx.key}>
                          <td className="col-date">{tx.dateFormatted}</td>
                          <td>
                            <Tag minimal={true} round={true}>
                              {tx.accountName}
                            </Tag>
                          </td>
                          <td>
                            <DescMain>
                              {isFlagged && (
                                <Tag
                                  intent={Intent.WARNING}
                                  minimal={true}
                                  round={true}
                                  style={{ marginRight: 6 }}
                                >
                                  Needs Review
                                </Tag>
                              )}
                              {isFlagged
                                ? stripNeedsReviewTag(tx.description)
                                : tx.description}
                            </DescMain>
                            {(tx.contactName &&
                              tx.contactName !== tx.description) ||
                            tx.referenceNumber ? (
                              <DescSub>
                                {[
                                  tx.contactName &&
                                  tx.contactName !== tx.description
                                    ? tx.contactName
                                    : null,
                                  tx.referenceNumber
                                    ? `#${tx.referenceNumber}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </DescSub>
                            ) : null}
                          </td>
                          <td>
                            <SourceText>{tx.sourceLabel}</SourceText>
                          </td>
                          <td
                            className="col-amount"
                            style={{
                              color: isIncome
                                ? tx.amount >= 0
                                  ? 'var(--color-green-300, #238551)'
                                  : 'var(--color-red-300, #cd4246)'
                                : tx.amount >= 0
                                  ? 'var(--color-red-300, #cd4246)'
                                  : 'var(--color-green-300, #238551)',
                            }}
                          >
                            {formatCurrencyAmount(tx.amount, baseCurrency)}
                          </td>
                          <td
                            style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                          >
                            {isCashflowTx ? (
                              <RowActions>
                                {isFlagged && (
                                  <Tooltip
                                    content="Confirm this category is correct and remove the Needs Review flag"
                                    position={Position.TOP}
                                  >
                                    <Button
                                      small={true}
                                      intent={Intent.SUCCESS}
                                      minimal={true}
                                      icon="tick"
                                      text="Approve"
                                      loading={approvingId === tx.referenceId}
                                      onClick={() => handleQuickApprove(tx)}
                                    />
                                  </Tooltip>
                                )}
                                <Button
                                  small={true}
                                  icon="edit"
                                  text="Change Category"
                                  onClick={() =>
                                    setRecategorizeTarget({
                                      referenceId: tx.referenceId!,
                                      date: tx.date,
                                      dateFormatted: tx.dateFormatted,
                                      accountId: tx.accountId,
                                      accountName: tx.accountName,
                                      description: tx.description,
                                      amount: tx.amount,
                                      direction: isIncome ? 'in' : 'out',
                                    })
                                  }
                                />
                              </RowActions>
                            ) : editRoute ? (
                              <Button
                                small={true}
                                minimal={true}
                                icon="edit"
                                text="Edit"
                                onClick={() => history.push(editRoute)}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </StyledTable>
              </TableScroll>
              <TableFooter>
                <span>
                  Showing {filteredTransactions.length} of{' '}
                  {allTransactions.length} transactions
                </span>
                <strong>
                  Filtered Total:{' '}
                  {formatCurrencyAmount(filteredTotal, baseCurrency)}
                </strong>
              </TableFooter>
            </>
          )}
        </TableCard>
      </PageContainer>

      <RecategorizeTransactionDialog
        target={recategorizeTarget}
        accounts={allAccounts as Account[]}
        currencyCode={baseCurrency}
        onClose={() => setRecategorizeTarget(null)}
      />
    </DashboardInsider>
  );
}

const PageContainer = styled.div`
  max-width: 1220px;
  margin: 0 auto;
  padding: 24px 28px 48px;
`;

const HeaderRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 18px;
`;

const TitleLine = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
`;

const PageTitle = styled.h2`
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  color: var(--color-dashboard-topbar-title-text, #1c2127);

  .${NS}-dark & {
    color: #f6f7f9;
  }
`;

const InfoBadge = styled.span`
  display: inline-flex;
  align-items: center;
  color: var(--color-gray2, #738091);
  cursor: help;
`;

const PageSubtitle = styled.p`
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const HeaderActions = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`;

const ControlsBar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 18px;
  padding: 10px 14px;
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-radius: 8px;

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
  }
`;

const PeriodButtons = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
`;

const RightControls = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
`;

const DateRangeLabel = styled.span`
  font-size: 12.5px;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const KpiGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px;
  margin-bottom: 18px;
`;

const KpiCard = styled.div<{ $accent?: 'green' | 'red' }>`
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-top: 3px solid
    ${({ $accent }) =>
      $accent === 'green'
        ? '#238551'
        : $accent === 'red'
          ? '#cd4246'
          : '#2d72d2'};
  border-radius: 8px;
  padding: 16px 18px;

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
    border-top-color: ${({ $accent }) =>
      $accent === 'green'
        ? '#32a467'
        : $accent === 'red'
          ? '#e76a6e'
          : '#4c90f0'};
  }
`;

const KpiLabel = styled.div`
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  color: var(--color-gray1, #5f6b7c);
  margin-bottom: 6px;

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const KpiValue = styled.div<{ $accent?: 'green' | 'red' }>`
  font-size: 24px;
  font-weight: 700;
  color: ${({ $accent }) =>
    $accent === 'green'
      ? '#1c6e42'
      : $accent === 'red'
        ? '#ac2f33'
        : 'inherit'};
  margin-bottom: 4px;

  .${NS}-dark & {
    color: ${({ $accent }) =>
      $accent === 'green'
        ? '#72ca9b'
        : $accent === 'red'
          ? '#fa999c'
          : '#f6f7f9'};
  }
`;

const KpiSub = styled.div`
  font-size: 12.5px;
  color: var(--color-gray2, #738091);
`;

const CategoryPillsWrap = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
`;

const CategoryPill = styled.button<{ $active: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12.5px;
  cursor: pointer;
  border: 1px solid
    ${({ $active }) =>
      $active ? '#2d72d2' : 'var(--color-dashboard-datatable-border, #d2dce2)'};
  background: ${({ $active }) =>
    $active
      ? 'rgba(45, 114, 210, 0.12)'
      : 'var(--color-dashboard-datatable-background, #ffffff)'};
  color: ${({ $active }) => ($active ? '#184a90' : 'inherit')};
  transition: all 0.15s ease;

  &:hover {
    border-color: #2d72d2;
  }

  .${NS}-dark & {
    background: ${({ $active }) =>
      $active
        ? 'rgba(76, 144, 240, 0.22)'
        : 'var(--color-dark-gray2, #252a31)'};
    border-color: ${({ $active }) =>
      $active ? '#4c90f0' : 'var(--color-dark-gray5, #404854)'};
    color: ${({ $active }) => ($active ? '#8abbff' : '#f6f7f9')};
  }
`;

const TableCard = styled.div`
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-radius: 8px;
  overflow: hidden;

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
  }
`;

const TableToolbar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--color-dashboard-datatable-border, #e5e8eb);

  .${NS}-dark & {
    border-bottom-color: var(--color-dark-gray5, #404854);
  }
`;

const ToolbarFilters = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`;

const TableScroll = styled.div`
  overflow-x: auto;
`;

const StyledTable = styled.table`
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;

  th {
    text-align: left;
    padding: 10px 16px;
    font-size: 11.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: var(--color-gray1, #5f6b7c);
    background: var(--color-light-gray5, #f6f7f9);
    border-bottom: 1px solid var(--color-dashboard-datatable-border, #e5e8eb);
  }

  td {
    padding: 11px 16px;
    border-bottom: 1px solid var(--color-light-gray4, #edeff2);
    vertical-align: middle;
  }

  tbody tr.is-clickable {
    cursor: pointer;
  }

  tbody tr:hover {
    background: rgba(45, 114, 210, 0.04);
  }

  .col-date {
    white-space: nowrap;
    color: var(--color-gray1, #5f6b7c);
    width: 120px;
  }

  .col-amount {
    text-align: right;
    white-space: nowrap;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .${NS}-dark & {
    th {
      background: var(--color-dark-gray3, #2f343c);
      color: var(--color-gray4, #abb3bf);
      border-bottom-color: var(--color-dark-gray5, #404854);
    }

    td {
      border-bottom-color: var(--color-dark-gray4, #383e47);
    }

    .col-date {
      color: var(--color-gray4, #abb3bf);
    }

    tbody tr:hover {
      background: rgba(255, 255, 255, 0.04);
    }
  }
`;

const DescMain = styled.div`
  font-weight: 500;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
`;

const RowActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
`;

const DescSub = styled.div`
  font-size: 12px;
  color: var(--color-gray2, #738091);
  margin-top: 2px;
`;

const SourceText = styled.span`
  font-size: 12.5px;
  color: var(--color-gray2, #738091);
`;

const TableFooter = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  font-size: 13px;
  background: var(--color-light-gray5, #f6f7f9);
  border-top: 1px solid var(--color-dashboard-datatable-border, #e5e8eb);

  .${NS}-dark & {
    background: var(--color-dark-gray3, #2f343c);
    border-top-color: var(--color-dark-gray5, #404854);
  }
`;

const LoadingWrap = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 56px 20px;
  color: var(--color-gray1, #5f6b7c);
`;

const EmptyWrap = styled.div`
  padding: 48px 20px;

  .${Classes.NON_IDEAL_STATE} {
    max-width: 460px;
  }
`;
