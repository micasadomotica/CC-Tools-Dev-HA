import { apiSessionUserId } from './apiSession.js';
import { apiReadPost } from './apiRead.js';
export const apiSessionState = () => ({ userId:apiSessionUserId() });
export const apiPost = (endpoint, body, options = {}) => apiReadPost(endpoint, body, { ...options, web:true });