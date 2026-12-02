const ACCENTED = 'ÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇáàäâãéèëêíìïîóòöôõúùüûñç';
const PLAIN = 'AAAAAEEEEIIIIOOOOOUUUUNCaaaaaeeeeiiiiooooouuuunc';

/**
 * Un texto de búsqueda sin acentos ni eñes, en minúsculas y con los espacios simplificados. Es la misma tabla que usa
 * la función `realfy_normalize_search` de la base, que llena `searchText`: las dos tienen que coincidir.
 */
export function normalizeSearch(text: string | null | undefined): string {
  let out = '';
  for (const ch of text ?? '') {
    const i = ACCENTED.indexOf(ch);
    out += i >= 0 ? PLAIN[i] : ch;
  }
  return out.toLowerCase().replace(/\s+/g, ' ').trim();
}
