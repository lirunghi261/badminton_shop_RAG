import {
  ArrowRightOutlined,
  CloseOutlined,
  ExclamationCircleOutlined,
  LoadingOutlined,
  ReloadOutlined,
  RobotOutlined,
  SendOutlined,
  SwapOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { Button, Card, Input, Tag } from "antd";
import { isAxiosError } from "axios";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  postRagChat,
  postRagFeedback,
  type RagChatErrorCode,
  type RagChatErrorResponse,
  type RagChatHistoryItem,
  type RagCitedProduct,
  type RagFeedbackRating,
} from "../../api/rag/chat.api";
import { advisorSuggestions } from "./advisorPrompts";
import { AdvisorCartAction } from "./AdvisorCartAction";
import { formatCurrency } from "./productPresentation";

interface ChatRequest {
  message: string;
  history: RagChatHistoryItem[];
}

interface ChatFailure {
  code?: RagChatErrorCode;
  requestId?: string;
  request: ChatRequest;
}

interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  citedProducts?: RagCitedProduct[];
  needsClarification?: boolean;
  missingFields?: string[];
  requestId?: string;
  pending?: boolean;
  feedbackToken?: string;
  failure?: ChatFailure;
}

const initialMessages: ChatMessage[] = [
  {
    id: 1,
    role: "assistant",
    content:
      "Bạn đang cần tư vấn vợt, giày hay một bộ sản phẩm? Mình sẽ dựa trên dữ liệu sản phẩm mà hệ thống trả về để gợi ý rõ ràng.",
  },
];

const fieldLabels: Record<string, string> = {
  budget: "ngân sách",
  experience: "trình độ chơi",
  playStyle: "lối chơi",
  preference: "ưu tiên sử dụng",
};

const errorMessages: Partial<Record<RagChatErrorCode, string>> = {
  VALIDATION_ERROR: "Câu hỏi chưa đúng định dạng. Bạn hãy thử gửi lại ngắn gọn hơn.",
  PAYLOAD_TOO_LARGE: "Đoạn hội thoại quá dài. Hãy bắt đầu một câu hỏi mới để tiếp tục.",
  UNSUPPORTED_MEDIA_TYPE: "Yêu cầu không đúng định dạng mà hệ thống hỗ trợ.",
  TOO_MANY_REQUESTS: "Bạn gửi yêu cầu hơi nhanh. Vui lòng thử lại sau ít phút.",
  RAG_UNAVAILABLE: "Trợ lý đang tạm thời chưa sẵn sàng. Bạn có thể thử lại sau.",
  RAG_TIMEOUT: "Phản hồi đang mất nhiều thời gian hơn dự kiến. Hãy thử lại.",
  INTERNAL_ERROR: "Có lỗi khi xử lý câu hỏi. Bạn hãy thử lại.",
};

function getConversationHistory(messages: ChatMessage[]): RagChatHistoryItem[] {
  return messages
    .filter((message) => !message.failure && !message.pending)
    .slice(-6)
    .map(({ role, content }) => ({ role, content: content.slice(0, 1000) }));
}

function isSafeProductPath(path: string): boolean {
  return /^\/products\/[a-z0-9-]+$/i.test(path);
}

function formatMissingField(field: string): string {
  return fieldLabels[field] ?? field;
}

function getChatFailure(error: unknown, request: ChatRequest): ChatFailure {
  if (!isAxiosError<RagChatErrorResponse>(error)) {
    return { request };
  }

  const apiError = error.response?.data?.error;
  return {
    code: apiError?.code,
    requestId: apiError?.requestId ?? error.response?.headers?.["x-request-id"],
    request,
  };
}

function getFailureMessage(failure: ChatFailure): string {
  return failure.code
    ? (errorMessages[failure.code] ?? "Không thể nhận phản hồi lúc này. Bạn hãy thử lại.")
    : "Không thể kết nối đến trợ lý. Hãy kiểm tra mạng rồi thử lại.";
}

function getProductComparison(product: RagCitedProduct) {
  const availableVariants = product.liveVariants.filter((variant) => variant.stock > 0);
  if (!availableVariants.length) return undefined;

  return {
    lowestPrice: Math.min(...availableVariants.map((variant) => variant.effectivePrice)),
    stock: availableVariants.reduce((total, variant) => total + variant.stock, 0),
  };
}

function ProductComparison({ products }: { products: RagCitedProduct[] }) {
  const productsToCompare = products.slice(0, 3);
  if (productsToCompare.length < 2) return null;

  const specifications = productsToCompare.map((product) =>
    new Map(product.specifications?.map((spec) => [spec.key, spec])));
  const criteria = new Map<string, string>();
  for (const specs of specifications) {
    for (const { key, label } of specs.values()) {
      if (!criteria.has(key)) criteria.set(key, label);
    }
  }
  const availability = productsToCompare.map(getProductComparison);
  const unavailable = "Chưa có dữ liệu";

  return (
    <section className="advisor-product-comparison" aria-label={`So sánh ${productsToCompare.length} sản phẩm`}>
      <div className="advisor-product-comparison-heading">
        <SwapOutlined aria-hidden="true" />
        <div>
          <strong>So sánh {productsToCompare.length} sản phẩm</strong>
          <span>Thông số lấy từ catalog. Giá và tồn kho theo SKU đang bán.</span>
        </div>
      </div>
      <div className="advisor-comparison-scroll" role="region" aria-label="Bảng thông số cuộn ngang" tabIndex={0}>
        <table className="advisor-comparison-table" aria-label="Thông số theo từng sản phẩm">
          <thead>
            <tr>
              <th scope="col">Tiêu chí</th>
              {productsToCompare.map(({ productId, path, name }) => (
                <th scope="col" key={productId}>{isSafeProductPath(path) ? <Link to={path}>{name}</Link> : name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Giá từ</th>
              {productsToCompare.map(({ productId }, index) => {
                const price = availability[index]?.lowestPrice;
                return <td key={productId}>{price === undefined ? unavailable : formatCurrency(price)}</td>;
              })}
            </tr>
            <tr>
              <th scope="row">Tồn kho</th>
              {productsToCompare.map(({ productId }, index) => <td key={productId}>{availability[index]?.stock ?? 0}</td>)}
            </tr>
            {[...criteria].map(([key, label]) => (
              <tr key={key}>
                <th scope="row">{label}</th>
                {productsToCompare.map(({ productId }, index) => {
                  const spec = specifications[index].get(key);
                  const value = spec?.value;
                  const display = typeof value === "boolean" ? (value ? "Có" : "Không") : value;
                  const formatted = display == null || display === ""
                    ? unavailable
                    : spec?.unit ? `${display} ${spec.unit}` : display;
                  return <td key={productId}>{formatted}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AnswerFeedback({ requestId, token }: { requestId: string; token: string }) {
  const sending = useRef(false);
  const [pending, setPending] = useState<RagFeedbackRating>();
  const [rating, setRating] = useState<RagFeedbackRating>();
  const [failed, setFailed] = useState(false);

  async function vote(choice: RagFeedbackRating) {
    if (sending.current || rating) return;
    sending.current = true;
    setPending(choice);
    setFailed(false);
    try {
      await postRagFeedback(requestId, token, choice);
      setRating(choice);
    } catch {
      setFailed(true);
    } finally {
      sending.current = false;
      setPending(undefined);
    }
  }

  return (
    <div className="advisor-answer-feedback" role="group" aria-label="Đánh giá câu trả lời">
      <Button size="small" aria-label="Hữu ích" aria-pressed={rating === "helpful"} loading={pending === "helpful"}
        disabled={!!pending || !!rating} onClick={() => void vote("helpful")}>Hữu ích</Button>
      <Button size="small" aria-label="Không hữu ích" aria-pressed={rating === "not_helpful"} loading={pending === "not_helpful"}
        disabled={!!pending || !!rating} onClick={() => void vote("not_helpful")}>Không hữu ích</Button>
      {rating ? <small role="status">Đã ghi nhận phản hồi.</small> : null}
      {failed ? <small role="status">Chưa gửi được phản hồi. Bạn có thể thử lại.</small> : null}
    </div>
  );
}

function CitedProductCard({ product }: { product: RagCitedProduct }) {
  const variants = product.liveVariants.slice(0, 2);
  const body = (
    <>
      <span className="advisor-cited-product-copy">
        <small>Nguồn sản phẩm đã kiểm chứng</small>
        <strong>{product.name}</strong>
      </span>
      <ArrowRightOutlined aria-hidden="true" />
      <span className="advisor-cited-variants">
        {variants.length > 0
          ? variants.map((variant) => (
              <span key={variant.sku}>
                {formatCurrency(variant.effectivePrice)} · Còn {variant.stock}
              </span>
            ))
          : "Chưa có biến thể đang bán"}
      </span>
    </>
  );

  if (!isSafeProductPath(product.path)) {
    return <div className="advisor-cited-product unavailable">{body}</div>;
  }

  return (
    <div className="advisor-cited-product-card">
      <Link className="advisor-cited-product" to={product.path}>
        {body}
      </Link>
      <AdvisorCartAction product={{ id: product.productId, slug: product.slug, name: product.name }} />
    </div>
  );
}

function AssistantMessage({
  message,
  onRetry,
  retryDisabled,
}: {
  message: ChatMessage;
  onRetry: (request: ChatRequest, failedMessage: ChatMessage) => void;
  retryDisabled: boolean;
}) {
  const failure = message.failure;

  if (failure) {
    return (
      <>
        <div className="advisor-chat-error-message">
          <ExclamationCircleOutlined aria-hidden="true" />
          <div>
            <strong>Không gửi được câu hỏi</strong>
            <span>{getFailureMessage(failure)}</span>
            {failure.requestId ? <small>Mã yêu cầu: {failure.requestId}</small> : null}
          </div>
        </div>
        <Button
          disabled={retryDisabled}
          icon={<ReloadOutlined />}
          onClick={() => onRetry(failure.request, message)}
          size="small"
        >
          Thử lại
        </Button>
      </>
    );
  }

  if (message.pending) {
    return (
      <span className="advisor-chat-pending">
        <LoadingOutlined aria-hidden="true" />
        Đang phân tích câu hỏi và kiểm tra nguồn sản phẩm…
      </span>
    );
  }

  return (
    <>
      <p>{message.content}</p>
      {message.needsClarification ? (
        <div className="advisor-clarification">
          <strong>Cần thêm thông tin</strong>
          <span>
            {message.missingFields?.length
              ? `Bạn có thể cho biết thêm: ${message.missingFields.map(formatMissingField).join(", ")}.`
              : "Bạn có thể bổ sung thêm nhu cầu để nhận gợi ý chính xác hơn."}
          </span>
        </div>
      ) : null}
      {message.citedProducts?.length ? (
        <>
          <ProductComparison products={message.citedProducts} />
          <div className="advisor-cited-products" aria-label="Sản phẩm được trích nguồn">
            {message.citedProducts.map((product) => (
              <CitedProductCard key={`${product.productId}-${product.slug}`} product={product} />
            ))}
          </div>
        </>
      ) : message.requestId ? (
        <span className="advisor-empty-citations">Phản hồi này chưa có sản phẩm phù hợp để trích nguồn.</span>
      ) : null}
      {message.requestId && message.feedbackToken ? (
        <AnswerFeedback requestId={message.requestId} token={message.feedbackToken} />
      ) : null}
      {message.requestId ? <small className="advisor-request-id">Mã yêu cầu: {message.requestId}</small> : null}
    </>
  );
}

export function AdvisorChatPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useState("");
  const [isWaiting, setIsWaiting] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const slowTimerRef = useRef<number | undefined>(undefined);
  const nextMessageId = useRef(2);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      if (slowTimerRef.current !== undefined) {
        window.clearTimeout(slowTimerRef.current);
      }
    };
  }, []);

  const requestAnswer = async (request: ChatRequest, failedMessage?: ChatMessage) => {
    if (controllerRef.current) return;

    const controller = new AbortController();
    controllerRef.current = controller;
    setIsWaiting(true);
    setIsSlow(false);
    slowTimerRef.current = window.setTimeout(() => setIsSlow(true), 6000);

    const responseMessageId = failedMessage?.id ?? nextMessageId.current++;
    const pendingMessage: ChatMessage = {
      id: responseMessageId,
      role: "assistant",
      content: "",
      pending: true,
    };
    setMessages((current) => failedMessage
      ? current.map((message) => message.id === responseMessageId ? pendingMessage : message)
      : [...current, pendingMessage]);

    try {
      const reply = await postRagChat(request, controller.signal);
      setMessages((current) =>
        current.map((message) =>
          message.id === responseMessageId
            ? {
                ...message,
                content: reply.answer,
                citedProducts: reply.citedProducts,
                needsClarification: reply.needsClarification,
                missingFields: reply.missingFields,
                requestId: reply.requestId,
                feedbackToken: reply.feedbackToken,
                pending: false,
              }
            : message,
        ),
      );
    } catch (error) {
      if (controller.signal.aborted) {
        setMessages((current) => failedMessage
          ? current.map((message) => message.id === responseMessageId ? failedMessage : message)
          : current.filter((message) => message.id !== responseMessageId));
        return;
      }

      const failure = getChatFailure(error, request);
      setMessages((current) =>
        current.map((message) =>
          message.id === responseMessageId
            ? {
                ...message,
                content: "",
                pending: false,
                failure,
              }
            : message,
        ),
      );
    } finally {
      if (slowTimerRef.current !== undefined) {
        window.clearTimeout(slowTimerRef.current);
        slowTimerRef.current = undefined;
      }
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setIsWaiting(false);
        setIsSlow(false);
      }
    }
  };

  const submitMessage = (text = input) => {
    const message = text.trim();
    if (!message || controllerRef.current) {
      return;
    }

    const request: ChatRequest = {
      message,
      history: getConversationHistory(messages),
    };

    const userMessageId = nextMessageId.current;
    nextMessageId.current += 1;
    setMessages((current) => [...current, { id: userMessageId, role: "user", content: message }]);
    setInput("");
    void requestAnswer(request);
  };

  const cancelRequest = () => {
    controllerRef.current?.abort();
  };

  return (
    <Card className="advisor-chat-card" bordered={false}>
      <div className="advisor-chat-header">
        <div>
          <span className="advisor-chat-orb"><RobotOutlined /></span>
          <div>
            <small>Trợ lý mua sắm</small>
            <strong>Hỏi AI tư vấn cầu lông</strong>
          </div>
        </div>
        <Tag>API RAG</Tag>
      </div>

      <div className="advisor-suggestions" aria-label="Gợi ý câu hỏi">
        {advisorSuggestions.map((suggestion) => (
          <button key={suggestion} type="button" onClick={() => submitMessage(suggestion)} disabled={isWaiting}>
            {suggestion}
          </button>
        ))}
      </div>

      <div className="advisor-chat-messages" aria-live="polite">
        {messages.map((message) => (
          <div className={`advisor-message ${message.role}`} key={message.id}>
            <span className="advisor-message-avatar" aria-hidden="true">
              {message.role === "assistant" ? <RobotOutlined /> : <UserOutlined />}
            </span>
            <div className="advisor-message-bubble">
              {message.role === "assistant"
                ? <AssistantMessage message={message} onRetry={requestAnswer} retryDisabled={isWaiting} />
                : <p>{message.content}</p>}
            </div>
          </div>
        ))}
      </div>

      {isWaiting && isSlow ? (
        <div className="advisor-request-slow">
          <span>Phản hồi đang chậm hơn bình thường.</span>
          <Button icon={<CloseOutlined />} onClick={cancelRequest} size="small" type="text">
            Hủy yêu cầu
          </Button>
        </div>
      ) : null}

      <div className="advisor-composer">
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 4 }}
          disabled={isWaiting}
          onChange={(event) => setInput(event.target.value)}
          onPressEnter={(event) => {
            if (!event.shiftKey) {
              event.preventDefault();
              submitMessage();
            }
          }}
          placeholder="Ví dụ: Tôi mới chơi, ngân sách 2 triệu, cần vợt dễ đánh"
          maxLength={1000}
          value={input}
        />
        <Button
          aria-label="Gửi câu hỏi cho trợ lý"
          disabled={!input.trim() || isWaiting}
          icon={<SendOutlined />}
          onClick={() => submitMessage()}
          type="primary"
        />
      </div>
    </Card>
  );
}
