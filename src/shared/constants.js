export const SCHEMA_VERSION = 2;
export const PLATFORMS = Object.freeze({ FLIPKART: 'flipkart.com' });
export const FULFILLED = new Set(['delivered', 'return_requested', 'returned', 'refunded']);
export const STATUS_RANK = {
  placed: 1, processing: 2, ready_to_dispatch: 3, shipped: 4,
  delivered: 5, return_requested: 6, returned: 7, refunded: 8, cancelled: 9,
};
