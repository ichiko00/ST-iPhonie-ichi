import {splitBilingual} from './bilingual.js';import {voiceDisplay} from './voice-display.js';
const unquote=s=>String(s||'').trim().replace(/^[「『“"']([\s\S]*)[」』”"']$/u,'$1').trim();
const comparable=s=>voiceDisplay(s).normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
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
export function alignVisibleBilingual(raw,lines){let previousEnd=0;return lines.map(line=>{const floor=previousEnd;previousEnd=line.end;const relative=String(raw).slice(line.start,line.end).search(/<tts\b/i),start=relative<0?-1:line.start+relative;if(start<line.start||start>=line.end)return line;const prefix=String(raw).slice(floor,start);
 const tagged=taggedBilingual(prefix,line,start,floor);
 if(tagged)return tagged;
 const repeated=repeatedChineseQuote(prefix,line.text);
 if(repeated)return {...line,start,displayStart:floor+repeated.index,visibleText:repeated.display,tagOnly:true,translation:repeated.translation};
 const match=prefix.match(/([「『“"])([^「」『』“”"\n]+)([」』”"])\s*([（(])([^\n]*?)([）)])(?:\s*([「『“"])([^「」『』“”"\n]+)([」』”"]))?\s*$/u);if(!match)return line;
 const original=unquote(match[2]),translation=unquote(match[5]),pair=splitBilingual(original+'（'+translation+'）');if(!pair.translation||(match[8]&&comparable(match[8])!==comparable(translation)))return line;
 const spoken=comparable(line.text),isOriginal=spoken===comparable(original),isChinese=spoken===comparable(translation);if(!isOriginal&&!isChinese)return line;
 const directives=isChinese?String(line.text).match(/^\s*(?:\[[^\]]+\]\s*)+/)?.[0]?.trim()||'':'';
 const display=match[8]?match[0].slice(0,match[0].lastIndexOf(match[7]+match[8]+match[9])).trimEnd():match[0].trim();
 return{...line,start,visibleText:display,displayStart:floor+match.index,tagOnly:true,translation,text:isOriginal?line.text:(directives?directives+' ':'')+original,visibleBilingual:true};});}
