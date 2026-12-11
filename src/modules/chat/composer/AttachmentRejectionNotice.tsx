import { useTranslation } from 'react-i18next';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';

import { MAX_CHAT_ATTACHMENT_COUNT, MAX_CHAT_ATTACHMENT_SIZE_MB } from '@/shared/constants';
import type { AttachmentRejection } from '@/shared/types';

type AttachmentRejectionNoticeProps = {
  rejections: AttachmentRejection[];
  onDismiss: () => void;
};

/**
 * Rendered by chat's ChatComposer above the attachment chips to name every
 * file the latest attach attempt refused and why. A refused file never gets a
 * chip, so without this it would simply be missing from the composer.
 */
const AttachmentRejectionNotice = ({ rejections, onDismiss }: AttachmentRejectionNoticeProps) => {
  const { t } = useTranslation('chat');

  if (rejections.length === 0) {
    return null;
  }

  return (
    <ComposerErrorNotice title={t('input.attachmentRejected.title', { count: rejections.length })}
      onDismiss={onDismiss} dismissLabel={t('input.attachmentRejected.dismiss')}>
        <ul className="mt-1 space-y-0.5">
          {rejections.map((rejection, index) => (
            <li key={`${rejection.fileName}-${index}`} className="flex min-w-0 gap-1">
              <span className="truncate font-medium" title={rejection.fileName}>{rejection.fileName}</span>
              <span className="shrink-0">
                {rejection.reason === 'too-large'
                  ? t('input.attachmentRejected.tooLarge', { maxSize: MAX_CHAT_ATTACHMENT_SIZE_MB })
                  : t('input.attachmentRejected.tooMany', { maxCount: MAX_CHAT_ATTACHMENT_COUNT })}
              </span>
            </li>
          ))}
        </ul>
    </ComposerErrorNotice>
  );
};

export default AttachmentRejectionNotice;
