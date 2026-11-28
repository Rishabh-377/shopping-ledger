export const SCHEMA_VERSION = 1;
export const PLATFORMS = Object.freeze({ FLIPKART: 'flipkart.com' });
export const ORDER_STATUS = Object.freeze({
  PLACED: 'placed', PROCESSING: 'processing', READY_TO_DISPATCH: 'ready_to_dispatch',
  SHIPPED: 'shipped', DELIVERED: 'delivered', CANCELLED: 'cancelled',
  RETURN_REQUESTED: 'return_requested', RETURNED: 'returned', REFUNDED: 'refunded',
});
export const NON_COUNTED = new Set([ORDER_STATUS.CANCELLED]);
export const FULFILLED = new Set([
  ORDER_STATUS.DELIVERED, ORDER_STATUS.RETURNED, ORDER_STATUS.REFUNDED,
]);
export const STATUS_RANK = {
  placed: 1, processing: 2, ready_to_dispatch: 3, shipped: 4,
  delivered: 5, return_requested: 6, returned: 7, refunded: 8,
  cancelled: 9,
};
