import { AlertCircle } from 'lucide-react';

type AuthErrorAlertProps = {
  errorMessage: string;
};

/** Rendered by the auth module's LoginForm and SetupForm to surface submit and session errors. */
export default function AuthErrorAlert({ errorMessage }: AuthErrorAlertProps) {
  if (!errorMessage) {
    return null;
  }

  return (
    <div
      role="alert"
      dir="auto"
      className="flex items-start gap-2.5 rounded-xl bg-foreground/5 p-3 text-foreground"
    >
      <AlertCircle aria-hidden className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-700 dark:text-amber-400" />
      <p className="text-sm leading-relaxed">{errorMessage}</p>
    </div>
  );
}
