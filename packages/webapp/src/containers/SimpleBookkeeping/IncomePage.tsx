import React, { useEffect } from 'react';
import { LedgerFlowPage } from './LedgerFlowPage';
import type { WithDashboardActionsProps } from '@/containers/Dashboard/withDashboardActions';
import { withDashboardActions } from '@/containers/Dashboard/withDashboardActions';

type IncomePageProps = WithDashboardActionsProps;

function IncomePageInner({ changePageTitle }: IncomePageProps) {
  useEffect(() => {
    changePageTitle('Income');
  }, [changePageTitle]);

  return <LedgerFlowPage mode="income" />;
}

export const IncomePage = withDashboardActions(IncomePageInner);
