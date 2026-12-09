import {
  Button,
  ButtonGroup,
  Icon as BlueprintIcon,
  Intent,
  Position,
  Spinner,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import moment from 'moment';
import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import styled from 'styled-components';
import { AccountantSuggestions } from './AccountantSuggestions';
import { BookkeeperChecklist } from './BookkeeperChecklist';
import { IncomeSpendingChart, MonthlyFlowPoint } from './IncomeSpendingChart';
import { ACCOUNT_TYPE } from '@/constants/accountTypes';
import { NS } from '@/constants/classes';
import { DialogsName } from '@/constants/dialogs';
import { AccountDialogAction } from '@/containers/Dialogs/AccountDialog/utils';
import {
  formatCurrencyAmount,
  getSimplePeriodDateRange,
  SIMPLE_PERIOD_OPTIONS,
  SimplePeriodKey,
} from '@/containers/SimpleBookkeeping/dateRanges';
import { useCashflowAccounts } from '@/hooks/query/cashflow-accounts';
import { useProfitLossJson } from '@/hooks/query/FinancialReports';
import {
  useCurrentOrganizationBaseCurrency,
  useCurrentOrganizationName,
} from '@/hooks/query/organization';
import {
  AccountingBasis,
  useCurrentOrganizationAccountingBasis,
} from '@/hooks/query/settings';
import { useDialogActions } from '@/hooks/state';

interface ProfitLossAmountMeta {
  amount?: number;
  formattedAmount?: string;
}

interface ProfitLossHorizontalTotal {
  fromDate?: string;
  toDate?: string;
  total?: ProfitLossAmountMeta;
}

interface ProfitLossNode {
  id: string | number;
  name: string;
  nodeType?: string;
  total?: ProfitLossAmountMeta;
  horizontalTotals?: ProfitLossHorizontalTotal[];
  children?: ProfitLossNode[];
}

interface CategoryBreakdownItem {
  id: number;
  name: string;
  amount: number;
  percentage: number;
}

interface CashflowAccountItem {
  id: number;
  name: string;
  accountType?: string;
  amount?: number;
  formattedAmount?: string;
  uncategorizedTransactionsCount?: number;
  lastFeedsUpdatedFromNow?: string;
  plaidInstitutionName?: string | null;
}

function findSection(
  nodes: ProfitLossNode[] | undefined,
  id: string,
): ProfitLossNode | undefined {
  if (!Array.isArray(nodes)) return undefined;
  return nodes.find((node) => String(node.id) === id);
}

function collectLeafCategories(
  nodes: ProfitLossNode[] | undefined,
): Array<{ id: number; name: string; amount: number }> {
  if (!Array.isArray(nodes)) return [];
  const items: Array<{ id: number; name: string; amount: number }> = [];

  const walk = (list: ProfitLossNode[]) => {
    for (const node of list) {
      const children = Array.isArray(node.children) ? node.children : [];
      const childrenWithActivity = children.filter(
        (child) => Math.abs(Number(child.total?.amount ?? 0)) > 0.001,
      );

      if (childrenWithActivity.length > 0) {
        walk(children);
      } else {
        const amt = Number(node.total?.amount ?? 0);
        if (Math.abs(amt) > 0.001 && typeof node.id === 'number') {
          items.push({ id: node.id, name: node.name, amount: amt });
        }
      }
    }
  };

  walk(nodes);
  return items;
}

export function BusinessDashboard() {
  const history = useHistory();
  const { openDialog } = useDialogActions();
  const organizationName = useCurrentOrganizationName();
  const baseCurrency = useCurrentOrganizationBaseCurrency() || 'USD';
  const orgBasis = useCurrentOrganizationAccountingBasis();

  const [period, setPeriod] = useState<SimplePeriodKey>('this_year');
  const [basis, setBasis] = useState<AccountingBasis | null>(null);
  const [breakdownTab, setBreakdownTab] = useState<'spending' | 'income'>(
    'spending',
  );

  const effectiveBasis: AccountingBasis = basis ?? orgBasis;
  const dateRange = useMemo(() => getSimplePeriodDateRange(period), [period]);

  const profitLossQuery = useMemo(
    () => ({
      fromDate: dateRange.fromDate,
      toDate: dateRange.toDate,
      basis: effectiveBasis,
      displayColumnsType: 'date_periods' as const,
      displayColumnsBy: 'month' as const,
      noneZero: false,
    }),
    [dateRange.fromDate, dateRange.toDate, effectiveBasis],
  );

  const {
    data: profitLossResponse,
    isLoading: isPlLoading,
    isFetching: isPlFetching,
  } = useProfitLossJson(profitLossQuery as any, {
    placeholderData: (prev) => prev,
  });

  const { data: rawCashflowAccounts = [], isLoading: isAccountsLoading } =
    useCashflowAccounts();

  const cashflowAccounts = rawCashflowAccounts as CashflowAccountItem[];

  const {
    totalIncome,
    totalSpending,
    netProfit,
    profitMargin,
    monthlyPoints,
    spendingBreakdown,
    incomeBreakdown,
  } = useMemo(() => {
    const sections = (
      profitLossResponse as unknown as { data?: ProfitLossNode[] } | undefined
    )?.data;
    const incomeNode = findSection(sections, 'INCOME');
    const otherIncomeNode = findSection(sections, 'OTHER_INCOME');
    const cosNode = findSection(sections, 'COST_OF_SALES');
    const expensesNode = findSection(sections, 'EXPENSES');
    const otherExpensesNode = findSection(sections, 'OTHER_EXPENSES');
    const netIncomeNode = findSection(sections, 'NET_INCOME');

    const inc =
      Number(incomeNode?.total?.amount ?? 0) +
      Number(otherIncomeNode?.total?.amount ?? 0);
    const spend =
      Number(cosNode?.total?.amount ?? 0) +
      Number(expensesNode?.total?.amount ?? 0) +
      Number(otherExpensesNode?.total?.amount ?? 0);
    const net =
      netIncomeNode?.total?.amount !== undefined
        ? Number(netIncomeNode.total.amount)
        : inc - spend;
    const margin = inc > 0 ? (net / inc) * 100 : 0;

    // Build monthly series from horizontalTotals
    const templateTotals =
      incomeNode?.horizontalTotals ||
      expensesNode?.horizontalTotals ||
      netIncomeNode?.horizontalTotals ||
      [];

    const spansMultipleYears =
      templateTotals.length > 1 &&
      moment(templateTotals[0]?.fromDate).year() !==
        moment(templateTotals[templateTotals.length - 1]?.fromDate).year();

    const points: MonthlyFlowPoint[] = templateTotals.map((periodMeta, idx) => {
      const mInc =
        Number(incomeNode?.horizontalTotals?.[idx]?.total?.amount ?? 0) +
        Number(otherIncomeNode?.horizontalTotals?.[idx]?.total?.amount ?? 0);
      const mSpend =
        Number(cosNode?.horizontalTotals?.[idx]?.total?.amount ?? 0) +
        Number(expensesNode?.horizontalTotals?.[idx]?.total?.amount ?? 0) +
        Number(otherExpensesNode?.horizontalTotals?.[idx]?.total?.amount ?? 0);
      const mNet =
        netIncomeNode?.horizontalTotals?.[idx]?.total?.amount !== undefined
          ? Number(netIncomeNode.horizontalTotals[idx].total?.amount ?? 0)
          : mInc - mSpend;

      const mDate = periodMeta.fromDate ? moment(periodMeta.fromDate) : null;
      return {
        key: `${periodMeta.fromDate ?? idx}`,
        label: mDate
          ? mDate.format(spansMultipleYears ? 'MMM YY' : 'MMM')
          : `M${idx + 1}`,
        fullLabel: mDate ? mDate.format('MMMM YYYY') : `Month ${idx + 1}`,
        income: mInc,
        spending: mSpend,
        net: mNet,
      };
    });

    // Category breakdowns
    const rawSpendingCats = [
      ...collectLeafCategories(expensesNode?.children),
      ...collectLeafCategories(cosNode?.children),
      ...collectLeafCategories(otherExpensesNode?.children),
    ].sort((a, b) => b.amount - a.amount);

    const spendDenominator = rawSpendingCats.reduce(
      (sum, item) => sum + Math.max(0, item.amount),
      0,
    );
    const spendItems: CategoryBreakdownItem[] = rawSpendingCats
      .slice(0, 8)
      .map((item) => ({
        ...item,
        percentage:
          spendDenominator > 0
            ? (Math.max(0, item.amount) / spendDenominator) * 100
            : 0,
      }));

    const rawIncomeCats = [
      ...collectLeafCategories(incomeNode?.children),
      ...collectLeafCategories(otherIncomeNode?.children),
    ].sort((a, b) => b.amount - a.amount);

    const incDenominator = rawIncomeCats.reduce(
      (sum, item) => sum + Math.max(0, item.amount),
      0,
    );
    const incItems: CategoryBreakdownItem[] = rawIncomeCats
      .slice(0, 8)
      .map((item) => ({
        ...item,
        percentage:
          incDenominator > 0
            ? (Math.max(0, item.amount) / incDenominator) * 100
            : 0,
      }));

    return {
      totalIncome: inc,
      totalSpending: spend,
      netProfit: net,
      profitMargin: margin,
      monthlyPoints: points,
      spendingBreakdown: spendItems,
      incomeBreakdown: incItems,
    };
  }, [profitLossResponse]);

  const {
    bankAccounts,
    creditCards,
    totalCashInBank,
    totalCreditCardBalance,
    totalUncategorized,
  } = useMemo(() => {
    const banks: CashflowAccountItem[] = [];
    const cards: CashflowAccountItem[] = [];
    let cashTotal = 0;
    let cardTotal = 0;
    let uncategorized = 0;

    for (const acc of cashflowAccounts) {
      uncategorized += Number(acc.uncategorizedTransactionsCount ?? 0);
      if (acc.accountType === ACCOUNT_TYPE.CREDIT_CARD) {
        cards.push(acc);
        cardTotal += Number(acc.amount ?? 0);
      } else {
        banks.push(acc);
        cashTotal += Number(acc.amount ?? 0);
      }
    }

    return {
      bankAccounts: banks,
      creditCards: cards,
      totalCashInBank: cashTotal,
      totalCreditCardBalance: cardTotal,
      totalUncategorized: uncategorized,
    };
  }, [cashflowAccounts]);

  const handleRecordIncome = () => {
    openDialog(DialogsName.MoneyInForm, { account_type: 'other_income' });
  };

  const handleRecordTransfer = () => {
    openDialog(DialogsName.MoneyOutForm, {
      account_type: 'transfer_to_account',
    });
  };

  const handleAddAccount = (accountType: string) => {
    openDialog(DialogsName.AccountForm, {
      action: AccountDialogAction.NewDefinedType,
      accountType,
    });
  };

  const activeBreakdown =
    breakdownTab === 'spending' ? spendingBreakdown : incomeBreakdown;

  return (
    <DashboardWrap>
      {/* Top Header & Period Selector */}
      <HeaderBar>
        <div>
          <GreetingRow>
            <DashboardTitle>
              {organizationName
                ? `${organizationName} Dashboard`
                : 'Business Dashboard'}
            </DashboardTitle>
            {isPlFetching && !isPlLoading && <Spinner size={16} />}
          </GreetingRow>
          <DashboardSubtitle>
            {dateRange.label} ({dateRange.formattedRange})
          </DashboardSubtitle>
        </div>

        <ControlsGroup>
          <PeriodStrip>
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
          </PeriodStrip>

          <Tooltip
            content="Cash basis counts money when it actually hits your bank or card. Accrual counts when a sale or bill is dated."
            position={Position.BOTTOM}
          >
            <ButtonGroup>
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
        </ControlsGroup>
      </HeaderBar>

      {/* Quick Actions Strip */}
      <QuickActionsGrid>
        <QuickActionCard
          $highlight={true}
          onClick={() => history.push('/cashflow-accounts')}
        >
          <QuickActionTop>
            <ActionIconWrap $bg="rgba(45, 114, 210, 0.14)" $color="#2d72d2">
              <BlueprintIcon icon="bank-account" size={18} />
            </ActionIconWrap>
            {totalUncategorized > 0 && (
              <Tag intent={Intent.WARNING} round={true}>
                {totalUncategorized} to review
              </Tag>
            )}
          </QuickActionTop>
          <QuickActionTitle>Banks &amp; Credit Cards</QuickActionTitle>
          <QuickActionDesc>
            Import statements &amp; categorize deposits and card purchases
          </QuickActionDesc>
        </QuickActionCard>

        <QuickActionCard onClick={handleRecordIncome}>
          <QuickActionTop>
            <ActionIconWrap $bg="rgba(35, 133, 81, 0.14)" $color="#238551">
              <BlueprintIcon icon="trending-up" size={18} />
            </ActionIconWrap>
          </QuickActionTop>
          <QuickActionTitle>Record Income</QuickActionTitle>
          <QuickActionDesc>
            Manually add a Resova payout, card batch, or cash deposit
          </QuickActionDesc>
        </QuickActionCard>

        <QuickActionCard onClick={() => history.push('/expenses/new')}>
          <QuickActionTop>
            <ActionIconWrap $bg="rgba(205, 66, 70, 0.14)" $color="#cd4246">
              <BlueprintIcon icon="trending-down" size={18} />
            </ActionIconWrap>
          </QuickActionTop>
          <QuickActionTitle>Record Expense</QuickActionTitle>
          <QuickActionDesc>
            Log a receipt, prop purchase, rent, or vendor expense
          </QuickActionDesc>
        </QuickActionCard>

        <QuickActionCard
          onClick={() => history.push('/financial-reports/profit-loss-sheet')}
        >
          <QuickActionTop>
            <ActionIconWrap $bg="rgba(121, 97, 219, 0.14)" $color="#634dbf">
              <BlueprintIcon icon="document" size={18} />
            </ActionIconWrap>
          </QuickActionTop>
          <QuickActionTitle>Profit &amp; Loss Report</QuickActionTitle>
          <QuickActionDesc>
            See your complete income, spending, and tax-ready totals
          </QuickActionDesc>
        </QuickActionCard>
      </QuickActionsGrid>

      {/* Monthly / Quarterly / Yearly Bookkeeper Checklist */}
      <BookkeeperChecklist
        totalUncategorized={totalUncategorized}
        manualCreditCards={creditCards
          .filter((card) => !card.plaidInstitutionName)
          .map((card) => ({ id: card.id, name: card.name }))}
      />

      {/* AI Accountant / CFO Cost-Saving Suggestions */}
      <AccountantSuggestions />

      {/* Main 4 KPI Cards */}
      <KpiGrid>
        <KpiCard
          $accent="green"
          onClick={() => history.push(`/income?period=${period}`)}
        >
          <KpiHeader>
            <KpiLabel>Money In (Income)</KpiLabel>
            <Tooltip
              content="Total revenue earned during this period across all income categories. Click to view every income transaction."
              position={Position.TOP}
            >
              <BlueprintIcon icon="info-sign" size={13} color="#8f99a8" />
            </Tooltip>
          </KpiHeader>
          <KpiValue $tone="green">
            {isPlLoading
              ? '—'
              : formatCurrencyAmount(totalIncome, baseCurrency)}
          </KpiValue>
          <KpiFooterLink>View all income →</KpiFooterLink>
        </KpiCard>

        <KpiCard
          $accent="red"
          onClick={() => history.push(`/spending?period=${period}`)}
        >
          <KpiHeader>
            <KpiLabel>Money Out (Spending)</KpiLabel>
            <Tooltip
              content="Total business expenses and direct costs during this period. Click to see every expense transaction."
              position={Position.TOP}
            >
              <BlueprintIcon icon="info-sign" size={13} color="#8f99a8" />
            </Tooltip>
          </KpiHeader>
          <KpiValue $tone="red">
            {isPlLoading
              ? '—'
              : formatCurrencyAmount(totalSpending, baseCurrency)}
          </KpiValue>
          <KpiFooterLink>View all spending →</KpiFooterLink>
        </KpiCard>

        <KpiCard
          $accent={netProfit >= 0 ? 'blue' : 'orange'}
          onClick={() => history.push('/financial-reports/profit-loss-sheet')}
        >
          <KpiHeader>
            <KpiLabel>What You Kept (Net Profit)</KpiLabel>
            <Tooltip
              content="Money In minus Money Out. Positive means your business made a profit in this period."
              position={Position.TOP}
            >
              <BlueprintIcon icon="info-sign" size={13} color="#8f99a8" />
            </Tooltip>
          </KpiHeader>
          <KpiValue $tone={netProfit >= 0 ? 'green' : 'red'}>
            {isPlLoading ? '—' : formatCurrencyAmount(netProfit, baseCurrency)}
          </KpiValue>
          <KpiFooterMeta>
            {totalIncome > 0
              ? `${profitMargin.toFixed(1)}% profit margin`
              : 'Open Profit & Loss →'}
          </KpiFooterMeta>
        </KpiCard>

        <KpiCard
          $accent="neutral"
          onClick={() => history.push('/cashflow-accounts')}
        >
          <KpiHeader>
            <KpiLabel>Cash vs. Credit Cards</KpiLabel>
            <Tooltip
              content="Your current bank/cash balances compared with current balances across your business credit cards."
              position={Position.TOP}
            >
              <BlueprintIcon icon="info-sign" size={13} color="#8f99a8" />
            </Tooltip>
          </KpiHeader>
          <KpiValue>
            {isAccountsLoading
              ? '—'
              : formatCurrencyAmount(totalCashInBank, baseCurrency)}
          </KpiValue>
          <KpiFooterMeta>
            {creditCards.length > 0
              ? `Credit Cards: ${formatCurrencyAmount(totalCreditCardBalance, baseCurrency)}`
              : `${bankAccounts.length} bank/cash account${bankAccounts.length === 1 ? '' : 's'}`}
          </KpiFooterMeta>
        </KpiCard>
      </KpiGrid>

      {/* Monthly Income vs Spending Chart */}
      <PanelCard>
        <PanelHeader>
          <div>
            <PanelTitle>Income vs. Spending by Month</PanelTitle>
            <PanelSub>
              Compare how much came in versus what you spent each month
            </PanelSub>
          </div>
          <Button
            small={true}
            minimal={true}
            rightIcon="arrow-right"
            text="Full Profit & Loss"
            onClick={() => history.push('/financial-reports/profit-loss-sheet')}
          />
        </PanelHeader>
        {isPlLoading ? (
          <CenteredSpinner>
            <Spinner size={26} />
          </CenteredSpinner>
        ) : (
          <IncomeSpendingChart
            points={monthlyPoints}
            currencyCode={baseCurrency}
          />
        )}
      </PanelCard>

      {/* Bottom 2-Column Section: Spending Breakdown + Banks & Credit Cards */}
      <TwoColGrid>
        {/* Left: Category Breakdown */}
        <PanelCard>
          <PanelHeader>
            <div>
              <PanelTitle>
                {breakdownTab === 'spending'
                  ? 'Where Your Money Went'
                  : 'Where Your Income Came From'}
              </PanelTitle>
              <PanelSub>Click any category to see its transactions</PanelSub>
            </div>
            <ButtonGroup>
              <Button
                small={true}
                active={breakdownTab === 'spending'}
                text="Spending"
                onClick={() => setBreakdownTab('spending')}
              />
              <Button
                small={true}
                active={breakdownTab === 'income'}
                text="Income"
                onClick={() => setBreakdownTab('income')}
              />
            </ButtonGroup>
          </PanelHeader>

          {isPlLoading ? (
            <CenteredSpinner>
              <Spinner size={24} />
            </CenteredSpinner>
          ) : activeBreakdown.length === 0 ? (
            <EmptyPanelNote>
              No {breakdownTab} recorded for {dateRange.label} yet.
            </EmptyPanelNote>
          ) : (
            <BreakdownList>
              {activeBreakdown.map((item) => (
                <BreakdownRow
                  key={item.id}
                  onClick={() =>
                    history.push(
                      `/${breakdownTab}?period=${period}&category=${item.id}`,
                    )
                  }
                >
                  <BreakdownRowTop>
                    <BreakdownName>{item.name}</BreakdownName>
                    <BreakdownAmount>
                      {formatCurrencyAmount(item.amount, baseCurrency)}
                      <BreakdownPct>{item.percentage.toFixed(0)}%</BreakdownPct>
                    </BreakdownAmount>
                  </BreakdownRowTop>
                  <BarTrack>
                    <BarFill
                      $color={
                        breakdownTab === 'spending' ? '#cd4246' : '#238551'
                      }
                      style={{
                        width: `${Math.max(2, Math.min(100, item.percentage))}%`,
                      }}
                    />
                  </BarTrack>
                </BreakdownRow>
              ))}
            </BreakdownList>
          )}

          <PanelFooter>
            <Button
              small={true}
              minimal={true}
              rightIcon="arrow-right"
              text={
                breakdownTab === 'spending'
                  ? 'Explore all spending'
                  : 'Explore all income'
              }
              onClick={() => history.push(`/${breakdownTab}?period=${period}`)}
            />
          </PanelFooter>
        </PanelCard>

        {/* Right: Banks & Credit Cards */}
        <PanelCard>
          <PanelHeader>
            <div>
              <PanelTitle>Your Banks &amp; Credit Cards</PanelTitle>
              <PanelSub>
                Click an account to review transactions or upload a statement
              </PanelSub>
            </div>
            <Tooltip
              content="Record a transfer from your bank account to pay off a credit card balance without double-counting expenses"
              position={Position.LEFT}
            >
              <Button
                small={true}
                icon="swap-horizontal"
                text="Pay Card"
                onClick={handleRecordTransfer}
              />
            </Tooltip>
          </PanelHeader>

          {isAccountsLoading ? (
            <CenteredSpinner>
              <Spinner size={24} />
            </CenteredSpinner>
          ) : cashflowAccounts.length === 0 ? (
            <EmptyPanelNote>
              No bank accounts or credit cards added yet. Add your business
              checking account and credit cards below to get started.
            </EmptyPanelNote>
          ) : (
            <AccountsSections>
              {bankAccounts.length > 0 && (
                <div>
                  <AccountGroupLabel>
                    Bank &amp; Cash Accounts
                  </AccountGroupLabel>
                  {bankAccounts.map((acc) => (
                    <AccountRow key={acc.id}>
                      <AccountInfo
                        onClick={() =>
                          history.push(
                            `/cashflow-accounts/${acc.id}/transactions`,
                          )
                        }
                      >
                        <BlueprintIcon
                          icon={
                            acc.accountType === ACCOUNT_TYPE.CASH
                              ? 'dollar'
                              : 'bank-account'
                          }
                          size={15}
                          color="#2d72d2"
                        />
                        <div>
                          <AccountName>{acc.name}</AccountName>
                          {acc.uncategorizedTransactionsCount ? (
                            <Tag
                              minimal={true}
                              intent={Intent.WARNING}
                              round={true}
                              style={{ marginTop: 2 }}
                            >
                              {acc.uncategorizedTransactionsCount} to categorize
                            </Tag>
                          ) : null}
                        </div>
                      </AccountInfo>
                      <AccountRight>
                        <AccountBalance>
                          {acc.formattedAmount ||
                            formatCurrencyAmount(
                              Number(acc.amount ?? 0),
                              baseCurrency,
                            )}
                        </AccountBalance>
                        <Tooltip
                          content="Import CSV statement"
                          position={Position.TOP}
                        >
                          <Button
                            small={true}
                            minimal={true}
                            icon="import"
                            onClick={() =>
                              history.push(
                                `/cashflow-accounts/${acc.id}/import`,
                              )
                            }
                          />
                        </Tooltip>
                      </AccountRight>
                    </AccountRow>
                  ))}
                </div>
              )}

              {creditCards.length > 0 && (
                <div>
                  <AccountGroupLabel>Credit Cards</AccountGroupLabel>
                  {creditCards.map((acc) => (
                    <AccountRow key={acc.id}>
                      <AccountInfo
                        onClick={() =>
                          history.push(
                            `/cashflow-accounts/${acc.id}/transactions`,
                          )
                        }
                      >
                        <BlueprintIcon
                          icon="credit-card"
                          size={15}
                          color="#c87619"
                        />
                        <div>
                          <AccountName>{acc.name}</AccountName>
                          {acc.uncategorizedTransactionsCount ? (
                            <Tag
                              minimal={true}
                              intent={Intent.WARNING}
                              round={true}
                              style={{ marginTop: 2 }}
                            >
                              {acc.uncategorizedTransactionsCount} to categorize
                            </Tag>
                          ) : null}
                        </div>
                      </AccountInfo>
                      <AccountRight>
                        <AccountBalance>
                          {acc.formattedAmount ||
                            formatCurrencyAmount(
                              Number(acc.amount ?? 0),
                              baseCurrency,
                            )}
                        </AccountBalance>
                        <Tooltip
                          content="Import CSV statement"
                          position={Position.TOP}
                        >
                          <Button
                            small={true}
                            minimal={true}
                            icon="import"
                            onClick={() =>
                              history.push(
                                `/cashflow-accounts/${acc.id}/import`,
                              )
                            }
                          />
                        </Tooltip>
                      </AccountRight>
                    </AccountRow>
                  ))}
                </div>
              )}
            </AccountsSections>
          )}

          <PanelFooter>
            <FooterActions>
              <Button
                small={true}
                minimal={true}
                icon="plus"
                text="Add Bank"
                onClick={() => handleAddAccount(ACCOUNT_TYPE.BANK)}
              />
              <Button
                small={true}
                minimal={true}
                icon="plus"
                text="Add Credit Card"
                onClick={() => handleAddAccount(ACCOUNT_TYPE.CREDIT_CARD)}
              />
            </FooterActions>
            <Button
              small={true}
              minimal={true}
              rightIcon="arrow-right"
              text="Manage all"
              onClick={() => history.push('/cashflow-accounts')}
            />
          </PanelFooter>
        </PanelCard>
      </TwoColGrid>
    </DashboardWrap>
  );
}

const DashboardWrap = styled.div`
  max-width: 1240px;
  margin: 0 auto;
  padding: 24px 28px 48px;
  display: flex;
  flex-direction: column;
  gap: 18px;
`;

const HeaderBar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 14px;
`;

const GreetingRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`;

const DashboardTitle = styled.h2`
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  color: var(--color-dashboard-topbar-title-text, #1c2127);

  .${NS}-dark & {
    color: #f6f7f9;
  }
`;

const DashboardSubtitle = styled.p`
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const ControlsGroup = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
`;

const PeriodStrip = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-radius: 6px;
  padding: 3px;

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
  }
`;

const QuickActionsGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
`;

const QuickActionCard = styled.button<{ $highlight?: boolean }>`
  text-align: left;
  cursor: pointer;
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid
    ${({ $highlight }) =>
      $highlight
        ? 'rgba(45, 114, 210, 0.45)'
        : 'var(--color-dashboard-datatable-border, #d2dce2)'};
  border-radius: 8px;
  padding: 14px 16px;
  transition:
    transform 0.12s ease,
    box-shadow 0.15s ease,
    border-color 0.15s ease;

  &:hover {
    transform: translateY(-1px);
    border-color: #2d72d2;
    box-shadow: 0 4px 12px rgba(17, 24, 28, 0.06);
  }

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: ${({ $highlight }) =>
      $highlight
        ? 'rgba(76, 144, 240, 0.55)'
        : 'var(--color-dark-gray5, #404854)'};
    color: #f6f7f9;

    &:hover {
      border-color: #4c90f0;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
    }
  }
`;

const QuickActionTop = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
`;

const ActionIconWrap = styled.div<{ $bg: string; $color: string }>`
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: ${({ $bg }) => $bg};
  color: ${({ $color }) => $color};
  display: flex;
  align-items: center;
  justify-content: center;
`;

const QuickActionTitle = styled.div`
  font-size: 14.5px;
  font-weight: 600;
  margin-bottom: 3px;
`;

const QuickActionDesc = styled.div`
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const KpiGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 14px;
`;

const KpiCard = styled.div<{
  $accent: 'green' | 'red' | 'blue' | 'orange' | 'neutral';
}>`
  cursor: pointer;
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-top: 3px solid
    ${({ $accent }) => {
      switch ($accent) {
        case 'green':
          return '#238551';
        case 'red':
          return '#cd4246';
        case 'blue':
          return '#2d72d2';
        case 'orange':
          return '#c87619';
        default:
          return '#5f6b7c';
      }
    }};
  border-radius: 8px;
  padding: 16px 18px;
  transition: box-shadow 0.15s ease;

  &:hover {
    box-shadow: 0 4px 12px rgba(17, 24, 28, 0.06);
  }

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
    border-top-color: ${({ $accent }) => {
      switch ($accent) {
        case 'green':
          return '#32a467';
        case 'red':
          return '#e76a6e';
        case 'blue':
          return '#4c90f0';
        case 'orange':
          return '#ec9a3c';
        default:
          return '#8f99a8';
      }
    }};
  }
`;

const KpiHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
`;

const KpiLabel = styled.div`
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const KpiValue = styled.div<{ $tone?: 'green' | 'red' }>`
  font-size: 26px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  margin-bottom: 6px;
  color: ${({ $tone }) =>
    $tone === 'green'
      ? '#1c6e42'
      : $tone === 'red'
        ? '#ac2f33'
        : 'var(--color-dashboard-topbar-title-text, #1c2127)'};

  .${NS}-dark & {
    color: ${({ $tone }) =>
      $tone === 'green' ? '#72ca9b' : $tone === 'red' ? '#fa999c' : '#f6f7f9'};
  }
`;

const KpiFooterLink = styled.div`
  font-size: 12.5px;
  font-weight: 500;
  color: #2d72d2;

  .${NS}-dark & {
    color: #8abbff;
  }
`;

const KpiFooterMeta = styled.div`
  font-size: 12.5px;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const PanelCard = styled.div`
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-radius: 8px;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
  }
`;

const PanelHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
`;

const PanelTitle = styled.h3`
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-dashboard-topbar-title-text, #1c2127);

  .${NS}-dark & {
    color: #f6f7f9;
  }
`;

const PanelSub = styled.div`
  font-size: 12.5px;
  color: var(--color-gray2, #738091);
  margin-top: 2px;
`;

const TwoColGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
  gap: 16px;
`;

const BreakdownList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
`;

const BreakdownRow = styled.div`
  cursor: pointer;
  padding: 4px 6px;
  margin: 0 -6px;
  border-radius: 6px;
  transition: background 0.12s ease;

  &:hover {
    background: rgba(45, 114, 210, 0.05);
  }

  .${NS}-dark &:hover {
    background: rgba(255, 255, 255, 0.05);
  }
`;

const BreakdownRowTop = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 5px;
  font-size: 13.5px;
`;

const BreakdownName = styled.span`
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const BreakdownAmount = styled.span`
  font-weight: 600;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
`;

const BreakdownPct = styled.span`
  font-size: 11.5px;
  font-weight: 400;
  color: var(--color-gray2, #738091);
  margin-left: 6px;
`;

const BarTrack = styled.div`
  height: 7px;
  border-radius: 999px;
  background: var(--color-light-gray4, #edeff2);
  overflow: hidden;

  .${NS}-dark & {
    background: var(--color-dark-gray4, #383e47);
  }
`;

const BarFill = styled.div<{ $color: string }>`
  height: 100%;
  border-radius: 999px;
  background: ${({ $color }) => $color};
`;

const AccountsSections = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1;
`;

const AccountGroupLabel = styled.div`
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--color-gray2, #738091);
  margin-bottom: 6px;
`;

const AccountRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 8px 6px;
  border-bottom: 1px solid var(--color-light-gray4, #edeff2);

  &:last-child {
    border-bottom: none;
  }

  .${NS}-dark & {
    border-bottom-color: var(--color-dark-gray4, #383e47);
  }
`;

const AccountInfo = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  flex: 1;
  min-width: 0;

  &:hover {
    color: #2d72d2;
  }

  .${NS}-dark &:hover {
    color: #8abbff;
  }
`;

const AccountName = styled.div`
  font-size: 13.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const AccountRight = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
`;

const AccountBalance = styled.span`
  font-size: 13.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
`;

const PanelFooter = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--color-light-gray4, #edeff2);

  .${NS}-dark & {
    border-top-color: var(--color-dark-gray4, #383e47);
  }
`;

const FooterActions = styled.div`
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
`;

const CenteredSpinner = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 40px 0;
`;

const EmptyPanelNote = styled.div`
  padding: 28px 12px;
  text-align: center;
  font-size: 13.5px;
  color: var(--color-gray2, #738091);
  flex: 1;
`;
