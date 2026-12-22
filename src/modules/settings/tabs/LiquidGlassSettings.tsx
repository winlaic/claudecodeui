import { Select, Slider } from 'glisse';
import { Gauge, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsRow from '@/modules/settings/SettingsRow';
import SettingsSection from '@/modules/settings/SettingsSection';
import { LIQUID_GLASS_CONTROLS } from '@/shared/constants';
import { useLiquidGlassPreferences } from '@/shared/hooks/useLiquidGlassPreferences';
import { Button } from '@/shared/ui';
import { LiquidGlass, LiquidGlassButton, LiquidGlassMenu } from '@/shared/ui/LiquidGlass';
import { snapLiquidGlassValue } from '@/shared/utils';
import '@/modules/settings/tabs/liquidGlassSettings.css';

const PREVIEW_BACKDROP = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="160"><defs><linearGradient id="g"><stop stop-color="#719fba"/><stop offset=".5" stop-color="#dfb892"/><stop offset="1" stop-color="#9b9fc5"/></linearGradient><pattern id="p" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="white" stroke-opacity=".4"/></pattern></defs><path fill="url(#g)" d="M0 0h640v160H0z"/><path fill="url(#p)" d="M0 0h640v160H0z"/></svg>')}`;

/** AppearanceSettingsTab exposes the documented Glisse properties without changing untouched component defaults. */
export default function LiquidGlassSettings() {
  const { t } = useTranslation('settings');
  const { preferences, preset, isDefault, deviceGroup, updatePreferences, selectPreset } = useLiquidGlassPreferences();
  const text = (key: string) => t(`appearanceSettings.liquidGlass.${key}`);
  const tint = preferences.tint ?? '#ffffff99';
  const alpha = Math.round(parseInt(tint.slice(7, 9), 16) / 255 * 100);

  return <SettingsSection title="Liquid Glass" description={text('description')}>
    <p className="text-xs text-muted-foreground">{text(`device.${deviceGroup}`)}</p>
    <SettingsCard>
      <SettingsRow label={text('preset.label')} description={text('preset.description')} className="flex-wrap">
        <LiquidGlassMenu className="liquid-glass-preset-menu" aria-label={text('preset.label')} icon={<><Gauge /><span>{text(`preset.${preset}`)}</span></>} align="end"
          items={(['full', 'low', 'custom'] as const).map(value => ({ label: `${preset === value ? '✓ ' : ''}${text(`preset.${value}`)}`, onSelect: () => selectPreset(value) }))} />
      </SettingsRow>
    </SettingsCard>
    <div className="relative isolate overflow-hidden rounded-2xl" data-testid="liquid-glass-preview">
      <img data-glisse-backdrop="" src={PREVIEW_BACKDROP} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <div className="relative flex flex-col gap-3 p-5 sm:p-6">
        <LiquidGlass className="rounded-3xl px-5 py-4 text-sm">{text('preview')}</LiquidGlass>
        <div className="flex justify-end"><LiquidGlassButton>{text('previewButton')}</LiquidGlassButton></div>
      </div>
    </div>
    <div className="flex justify-end">
      <Button variant="outline" size="sm" disabled={isDefault} onClick={() => updatePreferences(null)}>
        <RotateCcw aria-hidden="true" />{text('reset')}
      </Button>
    </div>
    <SettingsCard divided>
      {(Object.keys(LIQUID_GLASS_CONTROLS) as Array<keyof typeof LIQUID_GLASS_CONTROLS>).map(key => {
        const control = LIQUID_GLASS_CONTROLS[key];
        return <SettingsRow key={key} label={text(`${key}.label`)} description={text(`${key}.description`)}
          className="flex-col items-stretch gap-2 [&>div:last-child]:w-full">
          <div className="flex items-center gap-3">
            <Slider aria-label={text(`${key}.label`)} className="min-w-0 flex-1" min={control.min} max={control.max} step={control.step}
              value={preferences[key] ?? control.initial} onValueChange={value => updatePreferences({ [key]: snapLiquidGlassValue(key, value) })} />
            <output className="w-20 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
              {preferences[key] === undefined ? text('automatic') : preferences[key] === 0 ? text('off') : `${preferences[key]}${control.unit}`}
            </output>
          </div>
        </SettingsRow>;
      })}
      <SettingsRow label={text('tint.label')} description={text('tint.description')}
        className="flex-col items-stretch gap-2 [&>div:last-child]:w-full">
        <div className="flex items-center gap-3">
          <input type="color" aria-label={text('tint.label')} value={tint.slice(0, 7)}
            className="h-8 w-10 shrink-0 cursor-pointer rounded border border-input bg-transparent"
            onChange={event => updatePreferences({ tint: `${event.target.value}${tint.slice(7, 9)}` })} />
          <Slider aria-label={text('opacity')} className="min-w-0 flex-1" min={0} max={100} step={1} value={alpha}
            onValueChange={value => updatePreferences({ tint: `${tint.slice(0, 7)}${Math.round(value / 100 * 255).toString(16).padStart(2, '0')}` })} />
          <output className="w-20 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{preferences.tint ? `${alpha}%` : text('automatic')}</output>
        </div>
      </SettingsRow>
      <SettingsRow label={text('corners.label')} className="flex-wrap">
        <Select aria-label={text('corners.label')} size="sm" value={preferences.corners ?? 'auto'}
          onValueChange={value => updatePreferences({ corners: value === 'auto' ? undefined : value as 'round' | 'squircle' })}
          items={[{ value: 'auto', label: text('automatic') }, { value: 'round', label: text('corners.round') }, { value: 'squircle', label: text('corners.squircle') }]} />
      </SettingsRow>
      <SettingsRow label={text('stretch.label')} className="flex-wrap">
        <Select aria-label={text('stretch.label')} size="sm" value={preferences.stretch ?? 'auto'}
          onValueChange={value => updatePreferences({ stretch: value === 'auto' ? undefined : value as 'normal' | 'none' })}
          items={[{ value: 'auto', label: text('automatic') }, { value: 'normal', label: text('stretch.normal') }, { value: 'none', label: text('stretch.none') }]} />
      </SettingsRow>
    </SettingsCard>
  </SettingsSection>;
}
