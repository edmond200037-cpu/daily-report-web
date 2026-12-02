/** Normalize parent and child names with the same whitespace and case rules. */
const normalize = (value: string) => value.trim().replace(/　/g, ' ').replace(/\s+/g, ' ').toLocaleLowerCase('en-US');

export interface MasterSearchGroup<Parent, Key extends string = string> {
  key: Key;
  label: string;
  items: (parent: Parent) => readonly { id: string; value: string }[];
}

export type MasterSearchRow<Parent, Key extends string = string> = {
  parent: Parent;
  parentId: string;
  parentName: string;
  value: string;
} & (
  | { kind: 'parent'; groupKey: null; childId: null; field: null; count: number }
  | { kind: 'child'; groupKey: Key; childId: string; field: string }
);

/** Empty queries return parents only; matches keep parent/group/child input order. */
export function searchMasterItems<Parent extends { id: string; name: string }, Key extends string>(
  parents: readonly Parent[],
  groups: readonly MasterSearchGroup<Parent, Key>[],
  query: string,
): MasterSearchRow<Parent, Key>[] {
  const keyword = normalize(query);
  return parents.flatMap((parent) => {
    const children = groups.map((group) => ({ group, items: group.items(parent) }));
    const rows: MasterSearchRow<Parent, Key>[] = [];
    const common = { parent, parentId: parent.id, parentName: parent.name };
    if (!keyword || normalize(parent.name).includes(keyword)) {
      rows.push({ ...common, kind: 'parent', value: parent.name, groupKey: null, childId: null, field: null, count: children.reduce((count, entry) => count + entry.items.length, 0) });
    }
    if (keyword) {
      for (const { group, items } of children) {
        for (const child of items) {
          if (normalize(child.value).includes(keyword)) rows.push({ ...common, kind: 'child', value: child.value, groupKey: group.key, childId: child.id, field: group.label });
        }
      }
    }
    return rows;
  });
}
