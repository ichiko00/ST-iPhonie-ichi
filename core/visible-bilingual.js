import {splitBilingual} from './bilingual.js';import {voiceDisplay} from './voice-display.js';
const unquote=s=>String(s||'').trim().replace(/^[「『“"']([\s\S]*)[」』”"']$/u,'$1').trim();
const comparable=s=>voiceDisplay(s).normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
export const isCantoneseLanguage=value=>/^(?:粤语|粵語|广东话|廣東話|cantonese|yue(?:-[a-z0-9]+)*)$/i.test(String(value??'').trim());
const cantoneseSpeech=/[佢哋喺冇唔嘅嗰咗噉啲乜咩嚟嘢啱喎喇畀]|老[窦竇]|(?<![關关聯联體体])係(?![數数])/u;
function cantonesePair(original,translation) {
 return cantoneseSpeech.test(original)&&/\p{Script=Han}/u.test(translation)&&
  !cantoneseSpeech.test(translation)&&comparable(original)!==comparable(translation);
}
// A copied Chinese quote next to its own TTS tag is part of that utterance, not prose.
function repeatedChineseQuote(prefix, text) {
 const spoken = voiceDisplay(text).normalize('NFKC');
 if (!/\p{Script=Han}/u.test(spoken) || /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(spoken)) return null;
 const quote = /(?:“([^“”\n]+)”|「([^「」\n]+)」|『([^『』\n]+)』|"([^"\n]+)")[ \t]*$/u;
 const last = quote.exec(prefix);
 if (!last || voiceDisplay(last.slice(1).find(Boolean)).normalize('NFKC') !== spoken) return null;
 let index = last.index;
 for (;;) {
  const previous = quote.exec(prefix.slice(0, index));
  if (!previous || voiceDisplay(previous.slice(1).find(Boolean)).normalize('NFKC') !== spoken) break;
  index = previous.index;
 }
 return index === last.index ? null : { index, display: last[0].trimEnd(), translation: spoken };
}
// The card already supplies visible text in <tl>original | translation</tl>.
const TL_PAIR = /<tl\b[^<>]*>([^<>]{1,4000})<\/tl\s*>[ \t\r\n]*$/i;
function taggedBilingual(prefix, line, start, floor) {
 const match = TL_PAIR.exec(prefix);
 if (!match) return null;
 const parts = match[1].split(/[|｜]/);
 if (parts.length !== 2) return null;
 const [original, translation] = parts.map(unquote);
 const spoken = comparable(line.text), source = comparable(original), translated = comparable(translation);
 if (!source || !translated || (spoken !== source && spoken !== translated)) return null;
 const directives = String(line.text).match(/^\s*(?:\[[^\]]+\]\s*)+/)?.[0] || '';
 return {
  ...line, start, displayStart:floor + match.index, tagOnly:true,
  text:spoken === source ? line.text : directives + original,
  translation, visibleBilingual:true, explicitTranslation:source !== translated,
 };
}
// Only repair a tag when its adjacent, visible bilingual quote proves which language belongs in each field.
export function alignVisibleBilingual(raw,lines,isCantoneseSpeaker=()=>false){let previousEnd=0;return lines.map(line=>{const floor=previousEnd;previousEnd=line.end;const relative=String(raw).slice(line.start,line.end).search(/<tts\b/i),start=relative<0?-1:line.start+relative;if(start<line.start||start>=line.end)return line;const prefix=String(raw).slice(floor,start);
 const tagged=taggedBilingual(prefix,line,start,floor);
 if(tagged)return tagged;
 const repeated=repeatedChineseQuote(prefix,line.text);
 if(repeated)return {...line,start,displayStart:floor+repeated.index,visibleText:repeated.display,tagOnly:true,translation:repeated.translation};
 const cantonese=isCantoneseSpeaker(line.role);
 const match=prefix.match(/([「『“"])([^「」『』“”"\n]+)([」』”"])\s*([（(])([^\n]*?)([）)])(?:\s*([「『“"])([^「」『』“”"\n]+)([」』”"]))?\s*$/u);
 if(!match){
  const original=voiceDisplay(line.text),translation=unquote(voiceDisplay(line.translation));
  const displayStart=line.displayStart??line.start;
  if(!cantonese||displayStart===start||!cantonesePair(original,translation))return line;
  return {...line,displayStart,translation,visibleText:`「${original}」（${translation}）`,visibleBilingual:true,explicitTranslation:true};
 }
 const original=unquote(match[2]),translation=unquote(match[5]);
 const explicitTranslation=cantonese&&cantonesePair(original,translation);
 if((!explicitTranslation&&!splitBilingual(original+'（'+translation+'）').translation)||(match[8]&&comparable(match[8])!==comparable(translation)))return line;
 const spoken=comparable(line.text),isOriginal=spoken===comparable(original),isChinese=spoken===comparable(translation);if(!isOriginal&&!isChinese)return line;
 const directives=isChinese?String(line.text).match(/^\s*(?:\[[^\]]+\]\s*)+/)?.[0]?.trim()||'':'';
 const display=match[8]?match[0].slice(0,match[0].lastIndexOf(match[7]+match[8]+match[9])).trimEnd():match[0].trim();
 return{...line,start,visibleText:display,displayStart:floor+match.index,tagOnly:true,translation,text:isOriginal?line.text:(directives?directives+' ':'')+original,visibleBilingual:true,...(explicitTranslation?{explicitTranslation:true}:{})};});}
