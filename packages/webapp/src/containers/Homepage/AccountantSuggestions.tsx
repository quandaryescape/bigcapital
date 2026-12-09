import {
  Button,
  Collapse,
  Icon as BlueprintIcon,
  Intent,
  Tag,
} from '@blueprintjs/core';
import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import styled from 'styled-components';
import type { Account } from '@bigcapital/sdk-ts';
import { AppToaster } from '@/components';
import { NS } from '@/constants/classes';
import { useAccounts, useEditAccount } from '@/hooks/query/accounts';

export const AI_SUGGESTIONS_ACCOUNT_CODE = 'AICFO';

export interface AccountantSuggestion {
  id: string;
  title: string;
  category: 'tax' | 'cost_savings' | 'cash_flow' | 'bookkeeping';
  impact: string;
  priority: 'high' | 'medium' | 'low';
  summary: string;
  steps: string[];
  actionLabel?: string;
  actionPath?: string;
  status: 'open' | 'done' | 'dismissed';
  createdAt?: string;
}

interface SuggestionsStorePayload {
  version: number;
  updatedAt?: string;
  suggestions: AccountantSuggestion[];
}

function parseSuggestionsPayload(
  raw: string | null | undefined,
): SuggestionsStorePayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SuggestionsStorePayload;
    if (Array.isArray(parsed?.suggestions)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

const CATEGORY_LABELS: Record<AccountantSuggestion['category'], string> = {
  tax: 'Tax Strategy',
  cost_savings: 'Cost Savings',
  cash_flow: 'Cash Flow',
  bookkeeping: 'Bookkeeping',
};

export function AccountantSuggestions() {
  const history = useHistory();
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [showArchived, setShowArchived] = useState(false);

  const { data: inactiveAccounts = [], isLoading } = useAccounts({
    onlyInactive: true,
  });

  const { mutateAsync: editAccount, isPending: isSaving } = useEditAccount();

  const storeAccount = useMemo(
    () =>
      (inactiveAccounts as Array<Account & { description?: string }>).find(
        (acc) =>
          acc.code === AI_SUGGESTIONS_ACCOUNT_CODE ||
          acc.name === 'AI Accountant Suggestions',
      ),
    [inactiveAccounts],
  );

  const payload = useMemo(
    () => parseSuggestionsPayload(storeAccount?.description),
    [storeAccount?.description],
  );

  const allSuggestions = useMemo(() => payload?.suggestions ?? [], [payload]);
  const openSuggestions = useMemo(
    () => allSuggestions.filter((s) => s.status === 'open'),
    [allSuggestions],
  );
  const archivedSuggestions = useMemo(
    () => allSuggestions.filter((s) => s.status !== 'open'),
    [allSuggestions],
  );

  const displayedSuggestions = showArchived
    ? archivedSuggestions
    : openSuggestions;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const updateSuggestionStatus = async (
    id: string,
    nextStatus: 'open' | 'done' | 'dismissed',
  ) => {
    if (!storeAccount || !payload) return;
    const nextPayload: SuggestionsStorePayload = {
      ...payload,
      updatedAt: new Date().toISOString(),
      suggestions: payload.suggestions.map((s) =>
        s.id === id ? { ...s, status: nextStatus } : s,
      ),
    };

    try {
      await editAccount([
        storeAccount.id,
        {
          name: storeAccount.name,
          code: storeAccount.code ?? AI_SUGGESTIONS_ACCOUNT_CODE,
          accountType: storeAccount.accountType ?? 'other-expense',
          description: JSON.stringify(nextPayload),
        } as any,
      ]);

      AppToaster.show({
        message:
          nextStatus === 'done'
            ? 'Marked as done! Your AI CFO will note this on its next review.'
            : nextStatus === 'dismissed'
              ? 'Suggestion dismissed.'
              : 'Suggestion restored.',
        intent: Intent.SUCCESS,
      });
    } catch {
      AppToaster.show({
        message: 'Could not save suggestion update.',
        intent: Intent.DANGER,
      });
    }
  };

  if (isLoading && !storeAccount) {
    return null;
  }

  return (
    <CardWrap>
      <HeaderRow>
        <div>
          <TitleLine>
            <BlueprintIcon icon="lightbulb" size={17} color="#c87619" />
            <CardTitle>Accountant Suggestions</CardTitle>
            <Tag minimal={true} round={true} intent={Intent.SUCCESS}>
              {openSuggestions.length} active
            </Tag>
          </TitleLine>
          <CardSub>
            Concrete tax &amp; cost-saving opportunities from your AI CFO
            {payload?.updatedAt
              ? ` · Updated ${String(payload.updatedAt).slice(0, 10)}`
              : ''}
          </CardSub>
        </div>

        {archivedSuggestions.length > 0 && (
          <Button
            small={true}
            minimal={true}
            text={
              showArchived
                ? `Back to Active (${openSuggestions.length})`
                : `Completed / Dismissed (${archivedSuggestions.length})`
            }
            onClick={() => setShowArchived((v) => !v)}
          />
        )}
      </HeaderRow>

      {displayedSuggestions.length === 0 ? (
        <EmptyNote>
          {showArchived
            ? 'No completed or dismissed suggestions yet.'
            : 'No open accountant suggestions right now. Your Monthly CFO Savings & Tax Advisor will post new cost-saving opportunities here automatically.'}
        </EmptyNote>
      ) : (
        <SuggestionsList>
          {displayedSuggestions.map((item) => {
            const isExpanded = Boolean(expandedIds[item.id]);
            const priorityIntent =
              item.priority === 'high'
                ? Intent.DANGER
                : item.priority === 'medium'
                  ? Intent.WARNING
                  : Intent.NONE;

            return (
              <SuggestionItem key={item.id} $priority={item.priority}>
                <SuggestionTop>
                  <SuggestionMeta>
                    <Tag minimal={true} round={true} intent={Intent.SUCCESS}>
                      {item.impact}
                    </Tag>
                    <Tag minimal={true} round={true} intent={priorityIntent}>
                      {item.priority === 'high'
                        ? 'High Impact'
                        : item.priority === 'medium'
                          ? 'Medium Impact'
                          : 'Quick Win'}
                    </Tag>
                    <Tag minimal={true} round={true}>
                      {CATEGORY_LABELS[item.category] || 'Savings'}
                    </Tag>
                  </SuggestionMeta>

                  <ItemActions>
                    {item.status === 'open' ? (
                      <>
                        <Button
                          small={true}
                          minimal={true}
                          intent={Intent.SUCCESS}
                          icon="tick"
                          text="Done"
                          disabled={isSaving}
                          onClick={() =>
                            updateSuggestionStatus(item.id, 'done')
                          }
                        />
                        <Button
                          small={true}
                          minimal={true}
                          icon="cross"
                          title="Dismiss suggestion"
                          disabled={isSaving}
                          onClick={() =>
                            updateSuggestionStatus(item.id, 'dismissed')
                          }
                        />
                      </>
                    ) : (
                      <Button
                        small={true}
                        minimal={true}
                        icon="undo"
                        text="Restore"
                        disabled={isSaving}
                        onClick={() => updateSuggestionStatus(item.id, 'open')}
                      />
                    )}
                  </ItemActions>
                </SuggestionTop>

                <SuggestionTitle>{item.title}</SuggestionTitle>
                <SuggestionSummary>{item.summary}</SuggestionSummary>

                <FooterRow>
                  <Button
                    small={true}
                    minimal={true}
                    intent={Intent.PRIMARY}
                    icon={isExpanded ? 'chevron-up' : 'chevron-down'}
                    text={
                      isExpanded
                        ? 'Hide step-by-step guide'
                        : `How to do this (${item.steps.length} steps)`
                    }
                    onClick={() => toggleExpand(item.id)}
                  />

                  {item.actionPath && item.actionLabel && (
                    <Button
                      small={true}
                      minimal={true}
                      rightIcon="arrow-right"
                      text={item.actionLabel}
                      onClick={() => history.push(item.actionPath!)}
                    />
                  )}
                </FooterRow>

                <Collapse isOpen={isExpanded}>
                  <StepsBox>
                    <StepsHeading>Step-by-step instructions:</StepsHeading>
                    <StepsOl>
                      {item.steps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </StepsOl>
                  </StepsBox>
                </Collapse>
              </SuggestionItem>
            );
          })}
        </SuggestionsList>
      )}
    </CardWrap>
  );
}

const CardWrap = styled.div`
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-dashboard-datatable-border, #d2dce2);
  border-radius: 8px;
  padding: 18px 20px;

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
  }
`;

const HeaderRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
`;

const TitleLine = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
`;

const CardTitle = styled.h3`
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-dashboard-topbar-title-text, #1c2127);

  .${NS}-dark & {
    color: #f6f7f9;
  }
`;

const CardSub = styled.div`
  font-size: 12.5px;
  color: var(--color-gray2, #738091);
  margin-top: 3px;
`;

const SuggestionsList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
`;

const SuggestionItem = styled.div<{ $priority: 'high' | 'medium' | 'low' }>`
  padding: 14px 16px;
  border-radius: 8px;
  border: 1px solid var(--color-light-gray3, #e5e8eb);
  border-left: 4px solid
    ${({ $priority }) =>
      $priority === 'high'
        ? '#cd4246'
        : $priority === 'medium'
          ? '#c87619'
          : '#238551'};
  background: var(--color-light-gray5, #f6f7f9);

  .${NS}-dark & {
    background: var(--color-dark-gray3, #2f343c);
    border-color: var(--color-dark-gray5, #404854);
    border-left-color: ${({ $priority }) =>
      $priority === 'high'
        ? '#e76a6e'
        : $priority === 'medium'
          ? '#ec9a3c'
          : '#32a467'};
  }
`;

const SuggestionTop = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
`;

const SuggestionMeta = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
`;

const ItemActions = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
`;

const SuggestionTitle = styled.div`
  font-size: 14.5px;
  font-weight: 600;
  margin-bottom: 4px;
`;

const SuggestionSummary = styled.div`
  font-size: 13px;
  line-height: 1.48;
  color: var(--color-gray1, #5f6b7c);

  .${NS}-dark & {
    color: var(--color-gray4, #abb3bf);
  }
`;

const FooterRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
`;

const StepsBox = styled.div`
  margin-top: 10px;
  padding: 12px 14px;
  border-radius: 6px;
  background: var(--color-dashboard-datatable-background, #ffffff);
  border: 1px solid var(--color-light-gray3, #e5e8eb);

  .${NS}-dark & {
    background: var(--color-dark-gray2, #252a31);
    border-color: var(--color-dark-gray5, #404854);
  }
`;

const StepsHeading = styled.div`
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  color: var(--color-gray2, #738091);
  margin-bottom: 6px;
`;

const StepsOl = styled.ol`
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.55;

  li + li {
    margin-top: 4px;
  }
`;

const EmptyNote = styled.div`
  padding: 20px 10px;
  text-align: center;
  font-size: 13.5px;
  color: var(--color-gray2, #738091);
`;
