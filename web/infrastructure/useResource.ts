import { useEffect, useRef, useState } from 'react';
import { api } from './api';
export function useResource<T>(path: string, scopeKey: string | null = '') {
  const identity = `${scopeKey}::${path}`;
  const scope = useRef<string | null>(null);
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    if (!path) {
      setLoading(false);
      setError('');
      return () => {
        live = false;
      };
    }
    if (scope.current !== identity) {
      scope.current = identity;
      setData(null);
      setLoading(true);
    }
    setError('');
    api<T>(path)
      .then((value) => {
        if (live) setData(value);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Không thể tải dữ liệu.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [path, identity, revision]);
  return {
    data: scope.current === identity ? data : null,
    error: scope.current === identity ? error : '',
    loading: !!path && (scope.current !== identity || loading),
    reload: () => setRevision((n) => n + 1),
  };
}
