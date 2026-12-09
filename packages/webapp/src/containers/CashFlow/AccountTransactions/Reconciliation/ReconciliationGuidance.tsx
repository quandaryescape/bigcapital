import {
  Button,
  Callout,
  Collapse,
  Icon as BlueprintIcon,
  Intent,
  Tag,
} from '@blueprintjs/core';
import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import styled from 'styled-components';
import { formatReconciliationDate } from './utils';
import type { BankReconciliationTransactionResponse } from '@bigcapital/sdk-ts';
import { NS } from '@/constants/classes';
import { formatCurrencyAmount } from '@/containers/SimpleBookkeeping/dateRanges';

interface ReconcileStartGuideProps {
  selectedAccountId: number | null;
  accountType?: string | null;
  isPlaidConnected?: boolean;
  uncategorizedCount?: number;
}

/**
 * Plain-English guide shown on the /reconcile setup step.
 */
export function ReconcileStartGuide({
  selectedAccountId,
  accountType,
  isPlaidConnected,
  uncategorizedCount = 0,
}: ReconcileStartGuideProps) {
  const history = useHistory();
  const [open, setOpen] = useState(true);
  const isCreditCard = accountType === 'credit-card';

  return (
    <GuideWrap>
      <GuideHeader onClick={() => setOpen((v) => !v)}>
        <GuideHeaderLeft>
          <BlueprintIcon icon="help" size={15} color="#2d72d2" />
          <GuideTitle>How Reconciliation Works (3 Easy Steps)</GuideTitle>
        </GuideHeaderLeft>
        <Button
          minimal={true}
          small={true}
          icon={open ? 'chevron-up' : 'chevron-down'}
          text={open ? 'Hide' : 'Show'}
        />
      </GuideHeader>

      <Collapse isOpen={open}>
        <GuideBody>
          <StepsList>
            <li>
              <strong>Grab your monthly statement PDF:</strong> Log into your
              bank or credit card and open the statement for the month you want
              to verify.
            </li>
            <li>
              <strong>
                Type the Statement Ending Date &amp; Ending Balance:
              </strong>{' '}
              Copy the exact ending balance printed on the statement.{' '}
              {isCreditCard ? (
                <span>
                  For credit cards, enter your statement balance owed as a
                  positive number (e.g. <code>2711.56</code>).
                </span>
              ) : (
                <span>
                  Bigcapital will compare your checked transactions against this
                  exact number.
                </span>
              )}
            </li>
            <li>
              <strong>
                Check off matching transactions until Difference = $0.00:
              </strong>{' '}
              When Difference hits <strong>$0.00</strong>, click{' '}
              <strong>Finish</strong> — you now have proof nothing is missing or
              double-counted.
            </li>
          </StepsList>

          {selectedAccountId && uncategorizedCount > 0 && (
            <Callout
              intent={Intent.WARNING}
              icon="warning-sign"
              style={{ marginTop: 12 }}
              title={`${uncategorizedCount} uncategorized transaction${uncategorizedCount === 1 ? '' : 's'} waiting`}
            >
              <CalloutRow>
                <span>
                  Uncategorized bank-feed transactions won&apos;t appear during
                  reconciliation until they are categorized first.
                </span>
                <Button
                  small={true}
                  intent={Intent.WARNING}
                  rightIcon="arrow-right"
                  text="Categorize First"
                  onClick={() =>
                    history.push(
                      `/cashflow-accounts/${selectedAccountId}/transactions`,
                    )
                  }
                />
              </CalloutRow>
            </Callout>
          )}

          {selectedAccountId && isCreditCard && !isPlaidConnected && (
            <Callout
              intent={Intent.PRIMARY}
              icon="import"
              style={{ marginTop: 12 }}
              title="Manual Credit Card (CSV Upload)"
            >
              <CalloutRow>
                <span>
                  This card isn&apos;t synced via Plaid. Make sure you&apos;ve
                  uploaded the month&apos;s CSV statement and categorized its
                  charges before reconciling.
                </span>
                <Button
                  small={true}
                  intent={Intent.PRIMARY}
                  rightIcon="import"
                  text="Import CSV"
                  onClick={() =>
                    history.push(
                      `/cashflow-accounts/${selectedAccountId}/import`,
                    )
                  }
                />
              </CalloutRow>
            </Callout>
          )}
        </GuideBody>
      </Collapse>
    </GuideWrap>
  );
}

interface ReconcileLiveAdvisorProps {
  accountId: number;
  currencyCode: string;
  readOnly: boolean;
  hasEndingBalance: boolean;
  difference: number;
  isBalanced: boolean;
  transactions: BankReconciliationTransactionResponse[];
  selectedKeys: string[];
  uncategorizedCount: number;
  onToggleTransaction: (key: string) => void;
}

/**
 * Live Difference Detective & plain-English troubleshooting guide shown during active reconciliation.
 */
export function ReconcileLiveAdvisor({
  accountId,
  currencyCode,
  readOnly,
  hasEndingBalance,
  difference,
  isBalanced,
  transactions,
  selectedKeys,
  uncategorizedCount,
  onToggleTransaction,
}: ReconcileLiveAdvisorProps) {
  const history = useHistory();
  const [showTips, setShowTips] = useState(true);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const analysis = useMemo(() => {
    if (readOnly || !hasEndingBalance || isBalanced) {
      return {
        exactCheckMatches: [] as BankReconciliationTransactionResponse[],
        exactUncheckMatches: [] as BankReconciliationTransactionResponse[],
        pairMatch: null as
          | [
              BankReconciliationTransactionResponse,
              BankReconciliationTransactionResponse,
            ]
          | null,
        signFlipMatches: [] as BankReconciliationTransactionResponse[],
        isDivisibleBy9: false,
      };
    }

    const unchecked = transactions.filter((t) => !selectedSet.has(t.key));
    const checked = transactions.filter((t) => selectedSet.has(t.key));
    const netDelta = (t: BankReconciliationTransactionResponse) =>
      Number(t.debit ?? 0) - Number(t.credit ?? 0);

    // Note: difference = endingBalance - clearedBalance.
    // Checking an unchecked item adds netDelta(t) to clearedBalance, reducing difference by netDelta(t).
    // So exact check match has netDelta(t) === difference!
    const exactCheckMatches = unchecked
      .filter((t) => Math.abs(netDelta(t) - difference) <= 0.01)
      .slice(0, 3);

    // Unchecking a checked item subtracts netDelta(t) from clearedBalance, adding netDelta(t) to difference.
    // So exact uncheck match has netDelta(t) === -difference!
    const exactUncheckMatches = checked
      .filter((t) => Math.abs(netDelta(t) + difference) <= 0.01)
      .slice(0, 3);

    // Pair of 2 unchecked items summing to difference
    let pairMatch:
      | [
          BankReconciliationTransactionResponse,
          BankReconciliationTransactionResponse,
        ]
      | null = null;
    if (exactCheckMatches.length === 0 && exactUncheckMatches.length === 0) {
      const cap = Math.min(unchecked.length, 80);
      for (let i = 0; i < cap && !pairMatch; i += 1) {
        const a = unchecked[i];
        const da = netDelta(a);
        for (let j = i + 1; j < cap; j += 1) {
          const b = unchecked[j];
          if (Math.abs(da + netDelta(b) - difference) <= 0.01) {
            pairMatch = [a, b];
            break;
          }
        }
      }
    }

    // Half-difference sign-flip match (e.g. deposit entered as expense or vice versa)
    const halfAbs = Math.abs(difference) / 2;
    const signFlipMatches =
      halfAbs >= 0.01
        ? transactions
            .filter((t) => Math.abs(Math.abs(netDelta(t)) - halfAbs) <= 0.01)
            .slice(0, 2)
        : [];

    // Classic accounting transposition check: difference in cents divisible by 9
    const diffCents = Math.round(Math.abs(difference) * 100);
    const isDivisibleBy9 = diffCents >= 9 && diffCents % 9 === 0;

    return {
      exactCheckMatches,
      exactUncheckMatches,
      pairMatch,
      signFlipMatches,
      isDivisibleBy9,
    };
  }, [
    readOnly,
    hasEndingBalance,
    isBalanced,
    transactions,
    selectedSet,
    difference,
  ]);

  if (readOnly) {
    return null;
  }

  if (!hasEndingBalance) {
    return (
      <AdvisorCallout intent={Intent.PRIMARY} icon="info-sign">
        <strong>Step 1:</strong> Enter the <strong>Ending Balance</strong> from
        your bank or credit card statement above. As you check off transactions
        below, I&apos;ll help you spot any missing or mismatched items until
        Difference hits <strong>$0.00</strong>.
      </AdvisorCallout>
    );
  }

  if (isBalanced) {
    return (
      <AdvisorCallout intent={Intent.SUCCESS} icon="tick-circle">
        <strong>Balanced to the penny ($0.00 difference)!</strong> Every checked
        item matches your statement. Click <strong>Finish</strong> in the top
        toolbar to lock in this reconciliation.
      </AdvisorCallout>
    );
  }

  const absDiffFormatted = formatCurrencyAmount(
    Math.abs(difference),
    currencyCode,
  );
  const directionText =
    difference > 0
      ? `Your checked items in Bigcapital are ${absDiffFormatted} LOWER than your statement ending balance (you may need to check a deposit/credit or uncheck a withdrawal/charge).`
      : `Your checked items in Bigcapital are ${absDiffFormatted} HIGHER than your statement ending balance (you may need to check a withdrawal/charge or uncheck a deposit/credit).`;

  const formatTxLabel = (t: BankReconciliationTransactionResponse) => {
    const amount = Number(t.debit ?? 0) || Number(t.credit ?? 0);
    const typeLabel = Number(t.debit ?? 0) > 0 ? 'Deposit/In' : 'Payment/Out';
    return `${formatReconciliationDate(t.date)} · ${t.note || t.transactionNumber || t.transactionTypeLabel || typeLabel} (${formatCurrencyAmount(amount, currencyCode)})`;
  };

  return (
    <AdvisorBox>
      <AdvisorTop onClick={() => setShowTips((v) => !v)}>
        <AdvisorTopLeft>
          <BlueprintIcon icon="search-around" size={16} color="#c87619" />
          <strong>Reconcile Helper — Off by {absDiffFormatted}</strong>
          {analysis.exactCheckMatches.length > 0 ||
          analysis.exactUncheckMatches.length > 0 ? (
            <Tag intent={Intent.SUCCESS} minimal={true} round={true}>
              Exact match found!
            </Tag>
          ) : null}
        </AdvisorTopLeft>
        <Button
          minimal={true}
          small={true}
          icon={showTips ? 'chevron-up' : 'chevron-down'}
          text={showTips ? 'Hide Tips' : 'Show Tips'}
        />
      </AdvisorTop>

      <Collapse isOpen={showTips}>
        <AdvisorBody>
          <DirectionLine>{directionText}</DirectionLine>

          {analysis.exactCheckMatches.length > 0 && (
            <MatchSection>
              <MatchLabel>
                Exact match found! Checking this unchecked transaction brings
                Difference to $0.00:
              </MatchLabel>
              {analysis.exactCheckMatches.map((tx) => (
                <MatchRow key={tx.key}>
                  <span>{formatTxLabel(tx)}</span>
                  <Button
                    small={true}
                    intent={Intent.SUCCESS}
                    icon="tick"
                    text="Check this item"
                    onClick={() => onToggleTransaction(tx.key)}
                  />
                </MatchRow>
              ))}
            </MatchSection>
          )}

          {analysis.exactUncheckMatches.length > 0 && (
            <MatchSection>
              <MatchLabel>
                Exact match found! Unchecking this checked transaction brings
                Difference to $0.00:
              </MatchLabel>
              {analysis.exactUncheckMatches.map((tx) => (
                <MatchRow key={tx.key}>
                  <span>{formatTxLabel(tx)}</span>
                  <Button
                    small={true}
                    intent={Intent.WARNING}
                    icon="cross"
                    text="Uncheck this item"
                    onClick={() => onToggleTransaction(tx.key)}
                  />
                </MatchRow>
              ))}
            </MatchSection>
          )}

          {analysis.pairMatch && (
            <MatchSection>
              <MatchLabel>
                Possible 2-item match: These two unchecked transactions add up
                to {absDiffFormatted}:
              </MatchLabel>
              {analysis.pairMatch.map((tx) => (
                <MatchRow key={tx.key}>
                  <span>{formatTxLabel(tx)}</span>
                  <Button
                    small={true}
                    icon="tick"
                    text="Check"
                    onClick={() => onToggleTransaction(tx.key)}
                  />
                </MatchRow>
              ))}
            </MatchSection>
          )}

          {analysis.signFlipMatches.length > 0 && (
            <TipNote>
              <strong>Possible sign-flip:</strong> A transaction of{' '}
              <strong>
                {formatCurrencyAmount(Math.abs(difference) / 2, currencyCode)}
              </strong>{' '}
              (half your difference) appears in this period:{' '}
              <em>{formatTxLabel(analysis.signFlipMatches[0])}</em>.
              Double-check whether it was entered as Money In vs. Money Out.
            </TipNote>
          )}

          <ChecklistTitle>
            Quick things to check if you&apos;re still off:
          </ChecklistTitle>
          <TipsUl>
            {uncategorizedCount > 0 && (
              <li>
                <strong>{uncategorizedCount} uncategorized items</strong> are
                still waiting in this account&apos;s bank feed — categorize them
                first so they appear here.{' '}
                <InlineLink
                  type="button"
                  onClick={() =>
                    history.push(`/cashflow-accounts/${accountId}/transactions`)
                  }
                >
                  Open Bank Feed →
                </InlineLink>
              </li>
            )}
            <li>
              <strong>Check your statement Ending Balance &amp; Date:</strong>{' '}
              Make sure the number typed at the top matches your PDF statement
              exactly.
              {analysis.isDivisibleBy9
                ? ' (Your difference is divisible by 9 — that often means two digits were swapped, like 54 instead of 45!)'
                : ''}
            </li>
            <li>
              <strong>Missing bank fee, interest, or manual entry?</strong> Use{' '}
              <strong>+ Add Transaction</strong> in the top bar to record a fee
              or interest line without leaving this page.
            </li>
            <li>
              <strong>First reconcile after Wave → Plaid switch?</strong> Make
              sure the <em>Beginning Balance</em> matches the starting balance
              on your statement (if not, a single opening adjustment journal
              fixes it).
            </li>
          </TipsUl>
        </AdvisorBody>
      </Collapse>
    </AdvisorBox>
  );
}

const GuideWrap = styled.div`
  margin-bottom: 18px;
  border: 1px solid var(--x-recon-border, #d2dce2);
  border-left: 4px solid #2d72d2;
  border-radius: 6px;
  background: var(--x-recon-surface, #ffffff);
  overflow: hidden;
`;

const GuideHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px;
  cursor: pointer;
  background: rgba(45, 114, 210, 0.06);
`;

const GuideHeaderLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
`;

const GuideTitle = styled.strong`
  font-size: 13.5px;
`;

const GuideBody = styled.div`
  padding: 12px 16px 14px;
  font-size: 13px;
  line-height: 1.5;
`;

const StepsList = styled.ol`
  margin: 0;
  padding-left: 18px;

  li + li {
    margin-top: 6px;
  }
`;

const CalloutRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
`;

const AdvisorCallout = styled(Callout)`
  margin: 0 0 16px;
`;

const AdvisorBox = styled.div`
  margin: 0 0 16px;
  border: 1px solid rgba(200, 118, 25, 0.4);
  border-left: 4px solid #c87619;
  border-radius: 6px;
  background: rgba(200, 118, 25, 0.05);

  .${NS}-dark & {
    background: rgba(236, 154, 60, 0.08);
    border-color: rgba(236, 154, 60, 0.4);
    border-left-color: #ec9a3c;
  }
`;

const AdvisorTop = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px;
  cursor: pointer;
`;

const AdvisorTopLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13.5px;
`;

const AdvisorBody = styled.div`
  padding: 0 14px 14px;
  font-size: 13px;
  line-height: 1.5;
`;

const DirectionLine = styled.p`
  margin: 0 0 10px;
`;

const MatchSection = styled.div`
  padding: 10px 12px;
  margin-bottom: 10px;
  border-radius: 6px;
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid rgba(35, 133, 81, 0.35);

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
  }
`;

const MatchLabel = styled.div`
  font-weight: 600;
  font-size: 12.5px;
  margin-bottom: 6px;
  color: #1c6e42;

  .${NS}-dark & {
    color: #72ca9b;
  }
`;

const MatchRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 4px 0;
`;

const TipNote = styled.div`
  padding: 8px 10px;
  margin-bottom: 10px;
  border-radius: 5px;
  background: rgba(45, 114, 210, 0.08);
  font-size: 12.5px;
`;

const ChecklistTitle = styled.div`
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  opacity: 0.75;
  margin-bottom: 4px;
`;

const TipsUl = styled.ul`
  margin: 0;
  padding-left: 18px;

  li + li {
    margin-top: 4px;
  }
`;

const InlineLink = styled.button`
  background: none;
  border: none;
  padding: 0;
  color: #2d72d2;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;

  .${NS}-dark & {
    color: #8abbff;
  }
`;
