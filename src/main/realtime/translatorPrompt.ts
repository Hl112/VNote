import type { TranslatorPromptProfile } from '../../shared/types';
import { translatorLanguage, type detectSourceLang } from './language';

export interface TranslatorMessages {
  system?: string;
  user: string;
}

export type ResolvedPromptProfile = 'translategemma' | 'generic';

export function resolvePromptProfile(model: string, profile: TranslatorPromptProfile): ResolvedPromptProfile {
  if (profile === 'translategemma' || profile === 'generic') return profile;
  return /translategemma|translate[-_ ]?gemma/i.test(model || '') ? 'translategemma' : 'generic';
}

/**
 * Official TranslateGemma prompt template. Note: two blank lines between the instruction
 * line and the text to translate (i.e. three "\n" characters).
 */
export function buildTranslateGemmaPrompt(text: string, source: string, target: string): string {
  const s = translatorLanguage(source);
  const t = translatorLanguage(target);
  return (
    `You are a professional ${s.name} (${s.code}) to ${t.name} (${t.code}) translator. ` +
    `Your goal is to accurately convey the meaning and nuances of the original ${s.name} text while adhering to ` +
    `${t.name} grammar, vocabulary, and cultural sensitivities.\n` +
    `Produce only the ${t.name} translation, without any additional explanations or commentary. ` +
    `Please translate the following ${s.name} text into ${t.name}:\n\n\n${text}`
  );
}

export function buildTranslatorMessages(input: {
  text: string;
  source: string;
  target: string;
  model: string;
  promptProfile: TranslatorPromptProfile;
}): TranslatorMessages {
  const profile = resolvePromptProfile(input.model, input.promptProfile);
  if (profile === 'translategemma') {
    return { user: buildTranslateGemmaPrompt(input.text, input.source, input.target) };
  }
  const s = translatorLanguage(input.source);
  const t = translatorLanguage(input.target);
  return {
    system:
      `You are a professional translator. Translate the user's text from ${s.name} to ${t.name}. ` +
      `Preserve names, numbers, tone and formatting. Output only the translation, with no explanations, quotes, notes or commentary. ` +
      `Your entire reply must be just the ${t.name} translation: do not repeat, quote or summarise these instructions, do not describe your task or reasoning, ` +
      `and never write phrases such as "The user message is", "I need to translate", "output only the translation" or "Translation:" in your reply. ` +
      `Do not wrap the translation in quotation marks. ` +
      `Never comment on the source text or mention that it is garbled, incomplete or contains errors (for example, never write "the source text is garbled"). ` +
      `If the text is fragmentary or has transcription errors, translate the most likely intended meaning naturally for a live conversation. ` +
      `Always translate as ${t.name}, even if the text looks like another language.`,
    user: input.text
  };
}

export type { detectSourceLang };
