/** Current page metadata: title, breadcrumbs and the entity on screen (drives presence). */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';

const PageMetaContext = createContext({ title: '', breadcrumbs: [], entity: null, editing: false, set: () => {} });

export function PageMetaProvider({ children }) {
  const [meta, setMeta] = useState({ title: '', breadcrumbs: [], entity: null, editing: false });
  const value = useMemo(() => ({ ...meta, set: setMeta }), [meta]);
  return <PageMetaContext.Provider value={value}>{children}</PageMetaContext.Provider>;
}

export const usePageMeta = () => useContext(PageMetaContext);

/** Declare the page: sets document.title, breadcrumbs and presence information. */
export function usePage({ title, breadcrumbs = [], entity = null, editing = false }) {
  const { set } = useContext(PageMetaContext);
  const crumbKey = JSON.stringify(breadcrumbs);
  const entityKey = entity ? `${entity.type}:${entity.id}` : '';
  useEffect(() => {
    document.title = title ? `${title} · PRISM` : 'PRISM';
    set({ title, breadcrumbs, entity, editing });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, crumbKey, entityKey, editing, set]);
}
