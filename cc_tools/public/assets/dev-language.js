import { initializeI18n, configureLanguage, getLanguagePreference, getLanguage, translateText } from './i18n.js';
import { english } from './translations.js';

const selector = document.querySelector('#dev-language');
selector.value = getLanguagePreference();
initializeI18n();
// Only translate known interface controls. Preserve profile names, filenames,
// editable fields and strings from Creality even when they match a label.
const controls = 'button, .tool-title, #flow-badge, #flow-message, .favorite-profile-follow small, .status-badge, .toast';
const translated = new WeakMap();
function update(element) {
  if (!element || !element.matches(controls) || element.closest('[data-i18n-ignore]')) return;
  for (const node of element.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
    const previous = translated.get(node);
    const original = previous?.value === node.data ? previous.original : node.data;
    if (!Object.hasOwn(english,original.trim())) continue;
    const value = translateText(original);
    if (node.data !== value) node.data = value;
    translated.set(node,{original,value});
  }
}
function refresh(root) {
  if (root.nodeType === Node.ELEMENT_NODE) update(root);
  root.querySelectorAll?.(controls).forEach(update);
}
const observer = new MutationObserver(records => {
  for (const change of records) {
    if (change.type === 'characterData') update(change.target.parentElement);
    else {
      update(change.target);
      for (const node of change.addedNodes) if (node.nodeType === Node.ELEMENT_NODE) refresh(node);
    }
  }
});
function watch() {
  observer.disconnect();
  refresh(document.body);
  if (getLanguage() === 'en') observer.observe(document.body,{subtree:true,childList:true,characterData:true});
}
selector.addEventListener('change',()=>{ configureLanguage(selector.value); watch(); });
watch();
