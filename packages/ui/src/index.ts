// @voyage/ui: design tokens, components, the i18n engine and the API client shared by the two browser apps.
// Styles are not imported from here: each application imports '@voyage/ui/styles/index.css' once in its entry file.

export { cx, type ClassValue } from './lib/cx';
export { amountText, parseAmount, type ParsedAmount } from './lib/money';
export { errorText, useErrorText } from './lib/errors';
export { useDebounced } from './lib/dom';
export {
  isLockShortcut,
  lockedWhenLastSeen,
  tellOtherTabs,
  useSessionLock,
  ALIVE_EVERY_MS,
  IDLE_CHECK_MS,
  type LockReason,
  type SessionLockOptions,
  type SessionLockState,
} from './lib/sessionLock';

export { createLaunch, LAUNCH_ASK_MS, LAUNCH_HEADER, LAUNCH_NEW, type Launch, type LaunchSecret } from './lib/launch';

// API client
export {
  ApiError,
  createApi,
  isApiError,
  newIdempotencyKey,
  saveBlob,
  REQUEST_HEADER,
  REQUEST_HEADER_VALUE,
  type Api,
  type ApiOptions,
  type DownloadResult,
  type ListResult,
  type PostOptions,
  type QueryParams,
  type QueryValue,
  type RequestOptions,
  type UploadOptions,
  type ValidationIssue,
} from './api/client';

// i18n
export {
  I18nProvider,
  useI18n,
  translate,
  mergeDictionaries,
  directionOf,
  isLang,
  LANGS,
  LANG_NAMES,
  type Dictionaries,
  type Dictionary,
  type Direction,
  type I18nProviderProps,
  type I18nValue,
  type Lang,
  type MergedDictionaries,
  type Translate,
  type TranslateVars,
} from './i18n/I18nProvider';
export { COMMON_DICTIONARY, enumKey, type EnumName } from './i18n/common';
export {
  addDays,
  formatDate,
  formatNumber,
  formatPercent,
  parseDateValue,
  todayIso,
  toIsoDate,
  LOCALE_TAGS,
  type DateFormat,
  type DateValue,
} from './i18n/format';

// Components
export { KitProvider, type KitProviderProps } from './components/KitProvider';
export { AppLink, LinkProvider, type AppLinkProps, type LinkComponent } from './components/AppLink';
export { Icon, ICON_NAMES, isIconName, type IconName, type IconProps } from './components/Icon';
export { Button, IconButton, type ButtonProps, type ButtonSize, type ButtonVariant, type IconButtonProps } from './components/Button';
export { Field, FormGrid, useFieldControl, type FieldControlInput, type FieldControlProps, type FieldProps, type FieldSpan, type FormGridProps } from './components/Field';
export { Input, PasswordInput, Textarea, type InputProps, type PasswordInputProps, type TextareaProps } from './components/Input';
export { Select, type SelectOption, type SelectProps } from './components/Select';
export { Checkbox, Switch, type CheckboxProps, type SwitchProps } from './components/Checkbox';
export { Segmented, type SegmentedOption, type SegmentedProps } from './components/Segmented';
export { DateInput, type DateInputProps } from './components/DateInput';
export { MoneyInput, type MoneyInputProps } from './components/MoneyInput';
export { SearchInput, type SearchInputProps } from './components/SearchInput';
export { AsyncSelect, type AsyncSelectProps } from './components/AsyncSelect';
export { Card, Section, type CardProps, type SectionProps } from './components/Card';
export { PageHeader, type PageHeaderProps } from './components/PageHeader';
export { Tabs, TabPanel, type TabItem, type TabPanelProps, type TabsProps } from './components/Tabs';
export { Badge, StatusPill, type BadgeProps, type StatusPillProps, type Tone } from './components/Badge';
export { Table, type Column, type TableProps } from './components/Table';
export { Pagination, type PaginationProps } from './components/Pagination';
export { Modal, Drawer, type DrawerProps, type ModalProps, type ModalSize } from './components/Modal';
export { LockScreen, LOCK_FADE_MS, type LockScreenProps } from './components/LockScreen';
export { ConfirmDialog, ConfirmProvider, useConfirm, type ConfirmDialogProps, type ConfirmFn, type ConfirmOptions } from './components/ConfirmDialog';
export { ToastProvider, useToast, type ToastApi, type ToastOptions, type ToastTone } from './components/Toasts';
export { Alert, EmptyState, Skeleton, Spinner, type AlertProps, type AlertTone, type EmptyStateProps, type SkeletonProps, type SpinnerProps } from './components/Feedback';
export { KpiTile, type KpiTileProps } from './components/KpiTile';
export { DescriptionList, type DescriptionItem, type DescriptionListProps } from './components/DescriptionList';
export { Menu, type MenuAction, type MenuHeading, type MenuItem, type MenuProps, type MenuSeparator } from './components/Menu';
export { Stepper, type StepItem, type StepperProps } from './components/Stepper';
export { FileButton, type FileButtonProps } from './components/FileButton';
export { Money, type MoneyProps } from './components/Money';
export { DateText, type DateTextProps } from './components/DateText';
export { ErrorBoundary, ErrorPanel, type ErrorBoundaryProps, type ErrorPanelProps } from './components/ErrorBoundary';
export { QueryState, type QueryLike, type QueryStateProps } from './components/QueryState';
export { PrintPage, PageBreak, PrintSignatures, type PrintAgency, type PrintPageProps, type PrintSignaturesProps } from './components/PrintPage';
