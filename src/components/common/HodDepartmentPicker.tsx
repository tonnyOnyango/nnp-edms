import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useHodScope } from '@/hooks/useHodScope';

/** Lets a HOD who heads several departments work on all of them or just one. Hidden otherwise. */
export function HodDepartmentPicker({ className = '' }: { className?: string }) {
  const { departments, selected, setSelected, multiple } = useHodScope();
  if (!multiple) return null;
  return (
    <div className={`flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2 ${className}`}>
      <span className="text-sm text-muted-foreground shrink-0">Department</span>
      <Select value={selected} onValueChange={setSelected}>
        <SelectTrigger className="h-10 w-full sm:w-[18rem]" aria-label="Department"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All my departments ({departments.length})</SelectItem>
          {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}
