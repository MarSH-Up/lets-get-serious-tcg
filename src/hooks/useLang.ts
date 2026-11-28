import { useState } from 'react'

export type Lang = 'en' | 'es'

const STORAGE_KEY = 'app_lang'

function readLang(): Lang {
  return (localStorage.getItem(STORAGE_KEY) as Lang) ?? 'en'
}

export function useLang() {
  const [lang, setLangState] = useState<Lang>(readLang)

  function setLang(next: Lang) {
    localStorage.setItem(STORAGE_KEY, next)
    setLangState(next)
  }

  function t(en: string, es: string) {
    return lang === 'es' ? es : en
  }

  return { lang, setLang, t }
}
