export function selectAvailablePersona<T extends { id: string }>(items: T[], currentId: string | null, storedId: string | null): T | null {
  return items.find((item) => item.id === currentId) ?? items.find((item) => item.id === storedId) ?? items[0] ?? null;
}
