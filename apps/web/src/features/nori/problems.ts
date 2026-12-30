/** What went wrong at the provider of the learner, and what they can do about it. */
const PROBLEMS: Record<string, [vi: string, en: string]> = {
  AUTH_INVALID: ['API key không đúng hoặc đã hết hạn.', 'The API key is wrong or has expired.'],
  MISSING_API_KEY: ['Hãy nhập API key.', 'Enter an API key.'],
  NO_CREDIT: ['Tài khoản AI của bạn đã hết tiền hoặc hết hạn mức. Nạp thêm ở trang của nhà cung cấp.', 'Your AI account is out of credit or quota. Top it up at the provider.'],
  PROVIDER_REFUSED: ['Nhà cung cấp AI từ chối: key không có quyền dùng model này, hoặc họ không phục vụ khu vực này.', 'The AI provider refused: the key may not use this model, or the region is not served.'],
  MODEL_NOT_FOUND: ['Không có model này, hoặc key của bạn không dùng được model này. Chọn model khác hoặc kiểm tra lại key.', 'There is no such model, or your key may not use it. Pick another or check the key.'],
  RATE_LIMITED: ['Nhà cung cấp AI báo quá nhiều yêu cầu hoặc hết hạn mức. Chờ một phút rồi thử lại.', 'The AI provider reports too many requests or a used-up quota. Try again in a minute.'],
  PROVIDER_BUSY: ['Nhà cung cấp AI đang bận. Thử lại sau ít phút, hoặc chọn model khác.', 'The AI provider is busy. Try again in a few minutes, or pick another model.'],
  UPSTREAM_TIMEOUT: ['Model trả lời quá chậm. Hãy chọn model khác nhanh hơn.', 'The model took too long. Pick a faster one.'],
  PROVIDER_UNREACHABLE: ['Không kết nối được tới nhà cung cấp AI. Thử lại sau ít phút.', 'The AI provider could not be reached. Try again in a few minutes.'],
  EMPTY_ANSWER: ['Model suy nghĩ hết lượt mà chưa trả lời. Hãy hỏi ngắn hơn hoặc chọn model khác.', 'The model used up its room for thinking and gave no answer. Ask something shorter or pick another model.'],
  NOT_AN_API: ['Địa chỉ này không trả lời như một API AI. Kiểm tra lại địa chỉ API.', 'This address does not answer like an AI API. Check the API address.'],
  INVALID_BASE_URL: ['Địa chỉ API không dùng được.', 'This API address cannot be used.'],
  LOCAL_UNREACHABLE: ['Không kết nối được tới AI trên máy bạn. Hãy bật Ollama hoặc LM Studio và cho phép trang này truy cập (OLLAMA_ORIGINS hoặc CORS).', 'The AI on your computer could not be reached. Start Ollama or LM Studio and allow this site (OLLAMA_ORIGINS or CORS).'],
  NETWORK_ERROR: ['Không kết nối được. Kiểm tra mạng rồi thử lại.', 'No connection. Check your network and try again.'],
  TOO_FAST: ['Bạn gửi hơi nhanh. Chờ một phút rồi thử lại.', 'Too many requests at once. Try again in a minute.'],
};
/** Here the words of the provider say more than these: which model, which limit. */
const WITH_DETAIL = new Set(['NO_CREDIT', 'PROVIDER_REFUSED', 'MODEL_NOT_FOUND', 'RATE_LIMITED']);

export function providerProblem(code: string, detail: string, vi: boolean): string | null {
  const known = PROBLEMS[code]?.[vi ? 0 : 1];
  return known ? known + (detail && WITH_DETAIL.has(code) ? ` (${detail})` : '') : null;
}
