import { Button, Position, Tooltip } from '@blueprintjs/core';
import React from 'react';
import { SidebarOverlayBinded } from '../SidebarOverlay';
import { useMainSidebarMenu } from './hooks';
import { SidebarContainer } from './SidebarContainer';
import { SidebarHead } from './SidebarHead';
import { SidebarMenu } from './SidebarMenu';
import { useSimpleMode } from '@/hooks';
import { useSidebarSubmnuActions } from '@/hooks/state';

import '@/style/containers/Dashboard/Sidebar.scss';

/**
 * Dashboard sidebar.
 * @returns {JSX.Element}
 */
export function Sidebar() {
  const menu = useMainSidebarMenu();

  return (
    <SidebarContainer>
      <SidebarHead />

      <div className="sidebar__menu">
        <SidebarMenu menu={menu} />
      </div>
      <SidebarOverlayBinded />
      <SidebarModeSwitch />
      <SidebarFooterVersion />
    </SidebarContainer>
  );
}

/**
 * Toggle between Simple Menu (tailored plain-English view) and Full Accounting Menu.
 */
function SidebarModeSwitch() {
  const { simpleMode, toggleSimpleMode } = useSimpleMode();
  const { closeSidebarSubmenu } = useSidebarSubmnuActions();

  const handleToggle = () => {
    closeSidebarSubmenu();
    toggleSimpleMode();
  };

  return (
    <div className="sidebar__mode-switch">
      <Tooltip
        content={
          simpleMode
            ? 'Switch to the full accounting menu (all modules visible at top level)'
            : 'Switch back to the simplified plain-English menu'
        }
        position={Position.RIGHT}
      >
        <Button
          minimal={true}
          fill={true}
          alignText="left"
          className="sidebar__mode-switch-btn"
          icon={simpleMode ? 'applications' : 'clean'}
          text={simpleMode ? 'Simple Menu' : 'Full Menu'}
          rightIcon={
            <span className="sidebar__mode-switch-pill">
              {simpleMode ? 'Switch to Full' : 'Switch to Simple'}
            </span>
          }
          onClick={handleToggle}
        />
      </Tooltip>
    </div>
  );
}

/**
 * Sidebar footer version.
 * @returns {React.JSX}
 */
function SidebarFooterVersion() {
  const { REACT_APP_VERSION } = process.env;

  if (!REACT_APP_VERSION) {
    return null;
  }
  return <div className="sidebar__version">v{REACT_APP_VERSION}</div>;
}
