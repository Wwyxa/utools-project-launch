export const APP_ESCAPE_REQUEST_EVENT = "app-escape-request";

export interface AppEscapeRequestDetail {
  originalEvent: KeyboardEvent;
  handled: boolean;
  handle: () => void;
}

export type AppEscapeRequestEvent = CustomEvent<AppEscapeRequestDetail>;
export type AppEscapeRequestHandler = (event: AppEscapeRequestEvent) => void;

const priorityListeners = new Set<AppEscapeRequestHandler>();

export const requestAppEscape = (originalEvent: KeyboardEvent) => {
  const detail: AppEscapeRequestDetail = {
    originalEvent,
    handled: false,
    handle: () => {
      detail.handled = true;
    },
  };

  const event = new CustomEvent<AppEscapeRequestDetail>(APP_ESCAPE_REQUEST_EVENT, {
    cancelable: true,
    detail,
  });
  for (const handler of [...priorityListeners]) {
    if (detail.handled) break;
    handler(event);
  }
  if (!detail.handled && !event.defaultPrevented) window.dispatchEvent(event);

  return detail.handled || event.defaultPrevented;
};

export const addAppEscapeRequestListener = (handler: AppEscapeRequestHandler, priority = false) => {
  if (priority) {
    priorityListeners.add(handler);
    return () => priorityListeners.delete(handler);
  }
  const listener = (event: Event) => handler(event as AppEscapeRequestEvent);
  window.addEventListener(APP_ESCAPE_REQUEST_EVENT, listener);
  return () => window.removeEventListener(APP_ESCAPE_REQUEST_EVENT, listener);
};
