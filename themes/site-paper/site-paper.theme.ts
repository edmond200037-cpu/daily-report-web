// The site-paper theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in site-paper.settings.json and the generated site-paper.settings.ts;
// change them with `astryx experimental theme editor set site-paper ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {sitePaperSettings} from './site-paper.settings';

// 0.7.17 has no native trigger part. Scope its direct button through the
// segment's native input; keep the sm icon and leave typed pickers untouched.
const nativePickerSegment = {
  base: {
    ':has(input[type="date"], input[type="time"]) > button': {
      minInlineSize: 'var(--spacing-11)',
      minBlockSize: 'var(--spacing-11)',
      flexShrink: '0',
    },
  },
};

export const sitePaperTheme = defineTheme({
  extends: sitePaperSettings,
  name: 'site-paper',
  tokens: {
    '--color-info': ['#183531', '#a4d4c8'],
  },
  components: {
    'date-time-input-date-segment': nativePickerSegment,
    'date-time-input-time-segment': nativePickerSegment,
  },
});
