import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAllEmployees, seedEmployees } from '../db';
import { fetchEmployees } from './useSync';

/**
 * Shared employee list: device copy first, then the server's.
 * When nothing is cached on this device yet, wait for the server instead of
 * returning an empty list that never refreshes.
 */
export function useEmployees(isOnline) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['employees', { isOnline }],
    networkMode: 'always', // the saved copy must load offline too
    queryFn: async () => {
      const localData = await getAllEmployees();
      if (!isOnline) return localData;
      const fresh = fetchEmployees()
        .then(list => seedEmployees(list))
        .then(() => getAllEmployees());
      if (!localData.length) return fresh.catch(() => localData);
      fresh
        .then(list => queryClient.setQueryData(['employees', { isOnline }], list))
        .catch(() => { /* server unreachable: the device copy stays */ });
      return localData;
    },
    staleTime: 1000 * 60 * 5,
  });
  return { ...query, employees: query.data || [] };
}
