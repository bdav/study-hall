import type { ReactNode } from 'react';
import { Card, CardContent } from '@/components/ui/card';

/**
 * One figure and its label; with `icon` and `tone`, as a Recall Grade's
 * tile shows it, the icon beside the figure and both in the grade's colour.
 */
export function StatCard({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: string;
  icon?: ReactNode;
  tone?: string;
}) {
  return (
    <Card size="sm">
      <CardContent className={`text-center ${tone ?? ''}`}>
        <p className="flex items-center justify-center gap-2 text-2xl font-bold">
          {icon}
          {value}
        </p>
        <p className={`text-xs ${tone ? '' : 'text-white/60'}`}>{label}</p>
      </CardContent>
    </Card>
  );
}
