import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { List, ListItem } from '@astryxdesign/core/List';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { SiteSummary } from '../domain/shared';
import type { AccountPageState } from './account-view';
import { appState } from '../app/state';
import { changeSharedSiteMemberRole } from './account-controller';
import { RenameSiteSheet } from './rename-site-sheet';

export const siteRoleLabel = (role: string) => role === 'owner' ? '管理員' : role === 'editor' ? '編輯者' : '檢視者';
const roles = ['viewer', 'editor', 'owner'] as const;

function ReviewRequest({ id }: { id: string }) {
  const [more, setMore] = useState(false);
  return <VStack gap={2}>
    <Button label="核准為編輯者" size="lg" variant="primary" data-account-action="approve-editor" data-request-id={id} isDisabled={appState.accountActionBusy} />
    <Button label="⋯" aria-label="其他審核操作" size="lg" onClick={() => setMore(!more)} aria-expanded={more} />
    {more && <><Button label="核准為檢視者" size="lg" data-account-action="approve-viewer" data-request-id={id} isDisabled={appState.accountActionBusy} /><Button label="拒絕" size="lg" data-account-action="reject-request" data-request-id={id} isDisabled={appState.accountActionBusy} /></>}
  </VStack>;
}

export function SharedSiteDetails({ state, site }: { state: AccountPageState; site: SiteSummary }) {
  const userId = state.auth.user?.id;
  const members = state.members.filter((row) => row.siteId === site.id);
  const requests = state.requests.filter((row) => row.siteId === site.id);
  const identity = (id: string) => state.people?.[site.id]?.find((row) => row.userId === id)?.email || id;
  const lastOwner = site.role === 'owner' && !members.some((row) => row.role === 'owner' && row.userId !== userId);
  const count = state.sitePendingCounts?.[site.id];
  const reason = count === undefined ? '正在確認待同步資料，請稍候或重新讀取。' : count > 0 ? `請先同步，還有 ${count} 筆待同步` : lastOwner ? '請先把另一位成員設為管理員' : '';
  return <VStack gap={4} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <Heading level={2}>{site.name}</Heading>
    <Text>{siteRoleLabel(site.role)}</Text>
    <Text>加入碼：<code>{site.joinCode}</code></Text>
    <Button label="複製加入碼" aria-label={`複製 ${site.name} 加入碼`} size="lg" data-account-action="copy-join-code" data-site-id={site.id} isDisabled={appState.accountActionBusy} />
    {site.role === 'owner' && <VStack gap={3} as="section" id={`account-admin-${site.id}`}>
      <RenameSiteSheet site={site} isDisabled={appState.accountActionBusy} />
      <Heading level={3}>待審核申請</Heading>
      <List hasDividers>{requests.map((row) => <ListItem key={row.id} label={<VStack gap={2}><Text>{identity(row.userId)}</Text><ReviewRequest id={row.id} /></VStack>} />)}</List>
      {!requests.length && <Text>目前沒有待審核申請。</Text>}
      <Heading level={3}>現有成員</Heading>
      <List hasDividers>{members.map((row) => <ListItem key={row.userId} label={<VStack gap={2}>
        <Text>{identity(row.userId)}{row.userId === userId ? '（你）' : ''}</Text>
        <Selector label="成員角色" size="lg" value={row.role} onChange={(role) => { if (role && roles.includes(role as typeof roles[number])) void changeSharedSiteMemberRole(site.id, row.userId, role as typeof roles[number]); }} options={roles.map((role) => ({ value: role, label: siteRoleLabel(role), isDisabled: lastOwner && row.userId === userId && role !== 'owner' }))} isDisabled={appState.accountActionBusy || (lastOwner && row.userId === userId)} />
        {row.userId !== userId && <Button label="移除" size="lg" data-account-action="remove-member" data-site-id={site.id} data-user-id={row.userId} isDisabled={appState.accountActionBusy} />}
      </VStack>} />)}</List>
    </VStack>}
    {state.feedback && <Text role="status">{state.feedback}</Text>}
    {state.error && <Text role="alert">{state.error}</Text>}
    {reason && <Text>{reason}</Text>}
    <Button label="離開工地" variant="destructive" size="lg" data-account-action="leave-site" data-site-id={site.id} isDisabled={Boolean(reason) || appState.accountActionBusy} />
  </VStack>;
}
