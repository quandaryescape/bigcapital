import { Button, MenuItem, Position } from '@blueprintjs/core';
import { Select } from '@blueprintjs/select';
import React from 'react';
import { useHistory } from 'react-router-dom';
import type { QuickNewActionOption } from '@/constants/types';
import type { ItemRendererProps } from '@blueprintjs/select';
import { FormattedMessage as T, Icon } from '@/components';
import { useGetQuickNewMenu } from '@/constants/quickNewOptions';
import { useDialogActions } from '@/hooks/state';

/**
 * Quick New Dropdown.
 */
export function QuickNewDropdown() {
  const history = useHistory();
  const { openDialog } = useDialogActions();
  const quickNewOptions = useGetQuickNewMenu();

  // Can't continue if there is no any quick new menu items to display.
  if (quickNewOptions.length === 0) {
    return null;
  }
  // Handle click quick new button.
  const handleClickQuickNew = (option: QuickNewActionOption) => {
    if (option.dialogName) {
      openDialog(option.dialogName, option.dialogPayload);
      return;
    }
    if (option.path) {
      history.push(`/${option.path}`);
    }
  };

  // Item renderer.
  const itemRenderer = (
    item: QuickNewActionOption,
    { handleClick }: ItemRendererProps,
  ) => (
    <MenuItem
      key={item.name}
      text={item.name}
      label={item.label}
      onClick={handleClick}
    />
  );

  return (
    <Select
      items={quickNewOptions}
      itemRenderer={itemRenderer}
      onItemSelect={(type) => handleClickQuickNew(type)}
      popoverProps={{ minimal: false, position: Position.BOTTOM }}
      className={'form-group--quick-new-downDrop'}
      filterable={false}
    >
      <Button
        text={<T id={'quick_new'} />}
        icon={<Icon icon={'plus-24'} iconSize={20} />}
        minimal={true}
      />
    </Select>
  );
}
