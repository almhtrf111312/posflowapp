import { useState, useEffect } from 'react';
import { useLanguage } from '@/hooks/language-context';
import { Button } from '@/components/ui/button';
import { Globe, Check, Save } from 'lucide-react';
import { toast } from '@/lib/sonner-bridge';
import { Language } from '@/lib/i18n';
import { saveUnifiedStoreSettings } from '@/lib/store-settings-sync';

export function LanguageSection() {
  const { language, setLanguage, t, languages } = useLanguage();
  
  const currentSafeLang: Language = (language && languages.some(l => l.code === language)) ? language : 'ar';
  const [pendingLanguage, setPendingLanguage] = useState<Language>(currentSafeLang);

  useEffect(() => {
    if (language && languages.some(l => l.code === language)) {
      setPendingLanguage(language);
    }
  }, [language, languages]);

  const hasChanges = pendingLanguage !== (language || 'ar');

  const handleLanguageSelect = (value: string) => {
    setPendingLanguage(value as Language);
  };

  const handleSave = async () => {
    setLanguage(pendingLanguage);
    await saveUnifiedStoreSettings({ language: pendingLanguage });
    toast.success(t('settings.languageChanged', pendingLanguage));
  };

  const handleCancel = () => {
    setPendingLanguage(currentSafeLang);
  };

  const selectedLanguage = languages.find(l => l.code === pendingLanguage) || languages.find(l => l.code === 'ar') || languages[0];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-muted-foreground" />
          <span className="text-sm font-medium">{t('settings.language')}</span>
        </div>
        {/* Native <select>: the Radix dropdown did not take the choice on the Android device (round-3 test), like the
            other dropdowns that failed there; native selects (e.g. the drawer deposit currency) worked. */}
        <select
          className="w-40 min-h-9 rounded-md border border-input bg-background px-2 text-sm font-medium"
          value={pendingLanguage || 'ar'}
          onChange={e => handleLanguageSelect(e.target.value)}
          aria-label={t('settings.language')}
        >
          {languages.map((lang) => (
            <option key={lang.code} value={lang.code}>{lang.nativeName} ({lang.name})</option>
          ))}
        </select>
      </div>

      {hasChanges && (
        <div 
          className="flex gap-2 pt-1 animate-in fade-in-50 duration-200"
          dir={selectedLanguage?.direction || 'rtl'}
        >
          <Button size="sm" onClick={handleSave} className="flex-1 h-9 font-medium shadow-sm">
            <Save className="w-3.5 h-3.5 mx-1" />
            {t('common.save', pendingLanguage)}
          </Button>
          <Button variant="outline" size="sm" onClick={handleCancel} className="flex-1 h-9 font-medium">
            {t('common.cancel', pendingLanguage)}
          </Button>
        </div>
      )}
    </div>
  );
}
