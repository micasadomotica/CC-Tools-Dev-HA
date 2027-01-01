export function selectionGroupResolver(config) {
  const favorites = new Set((config.crealityFavorites || []).map(p => String(p.userId)));
  const priorities = new Set(config.priorityAuthors || []);
  return row => {
    const id = String(row.authorUserId || row.ownerUserId || row.favoriteProfileId || '');
    return !favorites.has(id) ? 'public' : priorities.has(id) ? 'priority' : 'favorites';
  };
}
export const selectionGroup = (config,row) => selectionGroupResolver(config)(row);