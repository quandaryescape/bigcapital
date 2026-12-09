import React from 'react';
import { AccountsPayableSection } from './AccountsPayableSection';
import { AccountsReceivableSection } from './AccountsReceivableSection';
import { BusinessDashboard } from './BusinessDashboard';
import { FinancialAccountingSection } from './FinancialAccountingSection';
import { ProductsServicesSection } from './ProductsServicesSection';
import { useSimpleMode } from '@/hooks';
import '@/style/pages/HomePage/HomePage.scss';

export function HomepageContent() {
  const { simpleMode } = useSimpleMode();

  if (simpleMode) {
    return <BusinessDashboard />;
  }

  return (
    <div className="financial-reports">
      <AccountsReceivableSection />
      <AccountsPayableSection />
      <FinancialAccountingSection />
      <ProductsServicesSection />
    </div>
  );
}
