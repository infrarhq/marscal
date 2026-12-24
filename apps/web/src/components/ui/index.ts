/**
 * Marscal component kit. Every page builds on these; do not re-implement
 * buttons, fields, tabs, badges, dialogs, sheets, menus or toasts locally.
 * Reference with props and snippets: docs/design-system.md.
 */
export { type Crumb, PageChrome, type PageWidth, useChrome } from "../chrome";
export {
  Button,
  type ButtonSize,
  type ButtonVariant,
  buttonClass,
  CopyButton,
  IconButton,
  useCopy,
} from "./buttons";
export { isNotFound, useAction, useLoad } from "./data";
export {
  ConfirmProvider,
  Dialog,
  Drawer,
  Inspector,
  InspectorLayout,
  Sheet,
  useConfirm,
} from "./dialogs";
export {
  Alert,
  ConsequenceList,
  Empty,
  ErrorNote,
  errorMessage,
  LoadingRows,
  RefetchLine,
  Skeleton,
  Spinner,
} from "./feedback";
export { Checkbox, CodeInput, Field, Input, Radio, SearchInput, Switch, ToggleRow } from "./fields";
export {
  Avatar,
  AvatarGroup,
  type AvatarSize,
  type AvatarTint,
  avatarTint,
  Badge,
  initials,
  StatusDot,
  type Tone,
} from "./identity";
export { isMac, Kbd, useShortcut } from "./keyboard";
export { useFocusTrap, useOverlayLayer } from "./layers";
export {
  BackLink,
  Card,
  KeyValue,
  ListRow,
  PageHead,
  Section,
  StatStrip,
  StatTile,
  SubHead,
} from "./layout";
export { Menu, type MenuItem, MoreIcon, OverflowMenu, Popover } from "./menus";
export { CommandBar, SaveBar, SaveCapsule, type SaveState, useUnsavedWarning } from "./saving";
export { RouteTabs, Segmented, type TabItem, Tabs } from "./tabs";
export { TimeZoneSelect } from "./time-zone";
export { type ToastOptions, ToastProvider, type ToastTone, useToast } from "./toasts";
export { Wordmark } from "./wordmark";
