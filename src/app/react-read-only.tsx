import { Text } from '@astryxdesign/core/Text';
import { isReadOnlySite } from './sync-runtime';

export function ReadOnlyNotice() {
  return isReadOnlySite() ? <Text display="block" role="status" style={{ padding: 'var(--spacing-3)', borderBlockEnd: 'thin solid var(--color-border)' }}>唯讀：你是此工地的檢視者，無法修改</Text> : null;
}
