import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from "../../app/providers/AuthProvider";

// Keep the date; employee and period selections belong to the previous branch.
export function useHrBranchScope() {
  const branch = useAuth().user?.activeBranch ?? '';
  const previous = useRef(branch);
  const [, setParams] = useSearchParams();
  useEffect(() => {
    if (previous.current === branch) return;
    previous.current = branch;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const key of ['employeeId', 'periodId', 'branchId']) next.delete(key);
        return next;
      },
      { replace: true },
    );
  }, [branch, setParams]);
  return branch;
}
