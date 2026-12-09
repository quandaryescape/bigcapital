import { Button, ButtonGroup, Checkbox, Intent, Tag } from '@blueprintjs/core';
import moment from 'moment';
import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import styled from 'styled-components';
import { NS } from '@/constants/classes';

type ChecklistTab = 'monthly' | 'quarterly' | 'yearly';

interface ManualCardInfo {
  id: number;
  name: string;
}

interface BookkeeperChecklistProps {
  totalUncategorized: number;
  manualCreditCards: ManualCardInfo[];
}

interface ChecklistItem {
  id: string;
  title: string;
  description: string;
  badgeText?: string;
  badgeIntent?: Intent;
  actionLabel: string;
  actionPath: string;
}

function getPeriodKey(tab: ChecklistTab): string {
  const now = moment();
  if (tab === 'yearly') return now.format('YYYY');
  if (tab === 'quarterly') return `${now.format('YYYY')}-Q${now.quarter()}`;
  return now.format('YYYY-MM');
}

function getPeriodLabel(tab: ChecklistTab): string {
  const now = moment();
  if (tab === 'yearly') return `Year-End (${now.format('YYYY')})`;
  if (tab === 'quarterly') return `Q${now.quarter()} ${now.format('YYYY')}`;
  return now.format('MMMM YYYY');
}

function readCheckedMap(storageKey: string): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function BookkeeperChecklist({
  totalUncategorized,
  manualCreditCards,
}: BookkeeperChecklistProps) {
  const history = useHistory();
  const [activeTab, setActiveTab] = useState<ChecklistTab>('monthly');
  const [checkedVersion, setCheckedVersion] = useState(0);

  const periodKey = getPeriodKey(activeTab);
  const storageKey = `bigcapital.bookkeeper_checklist.${activeTab}.${periodKey}`;

  const checkedMap = useMemo(
    () => readCheckedMap(storageKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storageKey, checkedVersion],
  );

  const toggleItem = (id: string) => {
    const next = { ...checkedMap, [id]: !checkedMap[id] };
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Ignore storage failures.
    }
    setCheckedVersion((v) => v + 1);
  };

  const items: ChecklistItem[] = useMemo(() => {
    if (activeTab === 'monthly') {
      const firstManualCard = manualCreditCards[0];
      return [
        {
          id: 'upload-amex-csv',
          title: 'Upload manual credit card CSVs (Amex)',
          description:
            manualCreditCards.length > 0
              ? `Download last month's CSV for ${manualCreditCards.map((c) => c.name).join(' & ')} and upload it so the AI Bookkeeper can categorize it.`
              : 'Import CSV statements for any bank or credit card not synced with Plaid.',
          badgeText: 'CSV Upload',
          badgeIntent: Intent.PRIMARY,
          actionLabel: firstManualCard ? 'Import CSV' : 'Banks & Cards',
          actionPath: firstManualCard
            ? `/cashflow-accounts/${firstManualCard.id}/import`
            : '/cashflow-accounts',
        },
        {
          id: 'review-needs-review',
          title: 'Check AI-flagged [NEEDS REVIEW] transactions',
          description:
            'Glance over any transactions your AI Bookkeeper wasn’t 100% sure about. If you fix a category, the AI learns it for next time.',
          badgeText: 'AI Review',
          badgeIntent: Intent.WARNING,
          actionLabel: 'View Flagged',
          actionPath: '/spending?search=%5BNEEDS%20REVIEW%5D',
        },
        {
          id: 'check-uncategorized',
          title: 'Confirm zero uncategorized bank & card lines',
          description:
            totalUncategorized > 0
              ? `${totalUncategorized} bank/card transaction${totalUncategorized === 1 ? '' : 's'} waiting for categorization (or wait for tomorrow's 8 AM AI run).`
              : 'All synced bank & credit card transactions are categorized!',
          badgeText:
            totalUncategorized > 0
              ? `${totalUncategorized} waiting`
              : 'All caught up',
          badgeIntent: totalUncategorized > 0 ? Intent.WARNING : Intent.SUCCESS,
          actionLabel: 'Open Banks',
          actionPath: '/cashflow-accounts',
        },
        {
          id: 'reconcile-statements',
          title: 'Reconcile monthly bank & credit card statements',
          description:
            'Match your ending balance on Novo, Chase, Capital One, and Amex against each statement so you know nothing was missed or duplicated.',
          actionLabel: 'Reconcile',
          actionPath: '/reconcile',
        },
        {
          id: 'review-pl-and-lock',
          title: 'Review Profit & Loss and lock the closed month',
          description:
            'Check how much your escape room kept last month, then lock the month so old numbers cannot change by accident.',
          actionLabel: 'Lock Month',
          actionPath: '/transactions-locking',
        },
      ];
    }

    if (activeTab === 'quarterly') {
      return [
        {
          id: 'q-pl-review',
          title: 'Review quarterly Profit & Loss for estimated taxes',
          description:
            'Check your quarterly net profit to set aside federal/state estimated taxes and review your profit margin trend.',
          actionLabel: 'Profit & Loss',
          actionPath: '/financial-reports/profit-loss-sheet',
        },
        {
          id: 'q-amusement-payroll',
          title: 'Verify Chicago Amusement Tax & payroll totals',
          description:
            'Confirm your amusement tax, payroll wages, and employer taxes match your filed quarterly returns.',
          actionLabel: 'View Spending',
          actionPath: '/spending?period=this_quarter',
        },
        {
          id: 'q-reconcile-lock',
          title: 'Confirm all 3 months are reconciled & locked',
          description:
            'Make sure every bank account and credit card statement in the quarter is reconciled and the quarter is locked.',
          actionLabel: 'Reconcile',
          actionPath: '/reconcile',
        },
        {
          id: 'q-balance-sheet',
          title: 'Check Balance Sheet (Cash, Credit Cards, Loans, Owner Draws)',
          description:
            'Verify your bank balances, credit card balances, EIDL loan balance, and Owner Drawings look accurate.',
          actionLabel: 'Balance Sheet',
          actionPath: '/financial-reports/balance-sheet',
        },
      ];
    }

    return [
      {
        id: 'y-reconcile-dec31',
        title: 'Confirm all 12 months reconciled through Dec 31',
        description:
          'Verify year-end statement balances for Novo, Fidelity, Chase, Capital One, and Amex cards.',
        actionLabel: 'Reconcile',
        actionPath: '/reconcile',
      },
      {
        id: 'y-1099-vendors',
        title: 'Check contractors / vendors paid $600+ for 1099s',
        description:
          'Review vendor totals before January 31 so any 1099-NEC filings go out on time.',
        actionLabel: 'Vendor Report',
        actionPath: '/financial-reports/transactions-by-vendors',
      },
      {
        id: 'y-uncategorized-cleanup',
        title: 'Clear any Uncategorized Income / Expense balances',
        description:
          'Make sure nothing is sitting in Uncategorized Income or Uncategorized Expense before sending books to your CPA.',
        actionLabel: 'Categories',
        actionPath: '/accounts',
      },
      {
        id: 'y-export-cpa',
        title: 'Export full-year Profit & Loss + Balance Sheet for your CPA',
        description:
          'Download PDF/Excel copies of your annual Profit & Loss and Balance Sheet, then lock the full fiscal year.',
        actionLabel: 'All Reports',
        actionPath: '/financial-reports',
      },
    ];
  }, [activeTab, manualCreditCards, totalUncategorized]);

  const completedCount = items.filter((item) =>
    Boolean(checkedMap[item.id]),
  ).length;

  return (
    <ChecklistCard>
      <ChecklistHeader>
        <div>
          <TitleRow>
            <ChecklistTitle>Your Bookkeeper To-Do List</ChecklistTitle>
            <Tag minimal={true} round={true}>
              {getPeriodLabel(activeTab)} · {completedCount}/{items.length} done
            </Tag>
          </TitleRow>
          <ChecklistSubtitle>
            Step-by-step routine for keeping your escape room books clean and
            tax-ready
          </ChecklistSubtitle>
        </div>

        <ButtonGroup>
          <Button
            small={true}
            active={activeTab === 'monthly'}
            intent={activeTab === 'monthly' ? Intent.PRIMARY : Intent.NONE}
            text="Monthly"
            onClick={() => setActiveTab('monthly')}
          />
          <Button
            small={true}
            active={activeTab === 'quarterly'}
            intent={activeTab === 'quarterly' ? Intent.PRIMARY : Intent.NONE}
            text="Quarterly"
            onClick={() => setActiveTab('quarterly')}
          />
          <Button
            small={true}
            active={activeTab === 'yearly'}
            intent={activeTab === 'yearly' ? Intent.PRIMARY : Intent.NONE}
            text="Yearly"
            onClick={() => setActiveTab('yearly')}
          />
        </ButtonGroup>
      </ChecklistHeader>

      <ChecklistItems>
        {items.map((item) => {
          const isChecked = Boolean(checkedMap[item.id]);
          return (
            <ChecklistRow key={item.id} $done={isChecked}>
              <RowLeft>
                <Checkbox
                  checked={isChecked}
                  onChange={() => toggleItem(item.id)}
                  style={{ marginBottom: 0, marginTop: 2 }}
                />
                <RowContent>
                  <RowTitleLine>
                    <RowTitle $done={isChecked}>{item.title}</RowTitle>
                    {item.badgeText && (
                      <Tag
                        minimal={true}
                        round={true}
                        intent={item.badgeIntent}
                      >
                        {item.badgeText}
                      </Tag>
                    )}
                  </RowTitleLine>
                  <RowDesc>{item.description}</RowDesc>
                </RowContent>
              </RowLeft>

              <Button
                small={true}
                minimal={false}
                rightIcon="arrow-right"
                text={item.actionLabel}
                onClick={() => history.push(item.actionPath)}
                style={{ flexShrink: 0 }}
              />
            </ChecklistRow>
          );
        })}
      </ChecklistItems>
    </ChecklistCard>
  );
}

const ChecklistCard = styled.div`
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-radius: 8px;
  padding: 18px 20px;

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
  }
`;

const ChecklistHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 14px;
`;

const TitleRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
`;

const ChecklistTitle = styled.h3`
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-dashboard-topbar-title-text, #1c2127);

  .${NS}-dark & {
    color: #f6f7f9;
  }
`;

const ChecklistSubtitle = styled.div`
  font-size: 12.5px;
  color: var(--color-gray2, #738091);
  margin-top: 3px;
`;

const ChecklistItems = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const ChecklistRow = styled.div<{ $done: boolean }>`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid var(--color-light-gray4, #edeff2);
  background: ${({ $done }) =>
    $done ? 'rgba(35, 133, 81, 0.05)' : 'var(--color-light-gray5, #f6f7f9)'};
  opacity: ${({ $done }) => ($done ? 0.72 : 1)};

  .${NS}-dark & {
    border-color: var(--color-dark-gray4, #383e47);
    background: ${({ $done }) =>
      $done ? 'rgba(50, 164, 103, 0.08)' : 'var(--color-dark-gray3, #2f343c)'};
  }
`;

const RowLeft = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: 1;
  min-width: 0;
`;

const RowContent = styled.div`
  flex: 1;
  min-width: 0;
`;

const RowTitleLine = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
`;

const RowTitle = styled.span<{ $done: boolean }>`
  font-size: 13.5px;
  font-weight: 600;
  text-decoration: ${({ $done }) => ($done ? 'line-through' : 'none')};
`;

const RowDesc = styled.div`
  font-size: 12.5px;
  color: var(--color-gray1, #5f6b7c);
  margin-top: 2px;
  line-height: 1.4;

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;
