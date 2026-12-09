import React, { useEffect } from 'react';
import { LedgerFlowPage } from './LedgerFlowPage';
import type { WithDashboardActionsProps } from '@/containers/Dashboard/withDashboardActions';
import { withDashboardActions } from '@/containers/Dashboard/withDashboardActions';

type SpendingPageProps = WithDashboardActionsProps;

function SpendingPageInner({ changePageTitle }: SpendingPageProps) {
  useEffect(() => {
    changePageTitle('Spending');
  }, [changePageTitle]);

  return <LedgerFlowPage mode="spending" />;
}

export const SpendingPage = withDashboardActions(SpendingPageInner);
