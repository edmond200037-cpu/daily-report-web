import { useRef, useState } from 'react';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { renameSharedSite } from './account-controller';

export function RenameSiteSheet({ site, isDisabled = false }: { site: { id: string; name: string }; isDisabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(site.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const composing = useRef(false);
  const pending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Button label="改名" aria-label={`改名 ${site.name}`} size="lg" ref={trigger} isDisabled={isDisabled} onClick={() => { composing.current = false; setName(site.name); setError(''); setOpen(true); }} />
    <BottomSheet label="工地改名" isOpen={open} onOpenChange={(next) => { if (!pending.current) setOpen(next); }} finalFocusRef={trigger} purpose="form" height="hug" padding={4}>
      <form ref={form} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDownCapture={(event) => {
        if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) { event.preventDefault(); event.stopPropagation(); }
      }} onSubmit={async (event) => {
        event.preventDefault();
        if (composing.current || pending.current) return;
        const trimmed = name.trim();
        if (!trimmed || Array.from(trimmed).length > 100) { setError('請輸入 1 至 100 字的工地名稱。'); return; }
        pending.current = true; setBusy(true); setError('');
        try { await renameSharedSite(site.id, trimmed); setOpen(false); }
        catch (failure) { setError(`改名失敗：${failure instanceof Error ? failure.message : '請確認網路與管理員權限後重試。'}`); }
        finally { pending.current = false; setBusy(false); }
      }}>
        <VStack gap={4}>
          <Heading level={2}>工地改名</Heading>
          <Text>所有成員重新載入後會使用新名稱；既有定稿保留原名。</Text>
          <TextInput label="工地名稱" value={name} onChange={setName} onEnter={() => { if (!composing.current) form.current?.requestSubmit(); }} size="lg" isRequired isDisabled={busy} />
          {error && <Text role="alert">{error}</Text>}
          <HStack gap={2}>
            <Button label="取消" type="button" size="lg" isDisabled={busy} onClick={() => setOpen(false)} />
            <Button label={busy ? '儲存中…' : '儲存'} type="submit" size="lg" isDisabled={busy} />
          </HStack>
        </VStack>
      </form>
    </BottomSheet>
  </>;
}
