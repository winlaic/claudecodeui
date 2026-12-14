import { AlertCircle } from 'lucide-react';

type ErrorBannerProps = {
  message: string;
};

/** Rendered by ProjectCreationWizard to surface the wizard's current error message. */
export default function ErrorBanner({ message }: ErrorBannerProps) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 text-destructive">
      <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
      <p className="text-sm">{message}</p>
    </div>
  );
}
