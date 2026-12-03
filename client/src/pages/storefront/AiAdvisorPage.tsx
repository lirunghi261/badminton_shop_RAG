import {
  CompassOutlined,
  DollarOutlined,
  RobotOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import { SeoHead } from "../../components/common/SeoHead";
import { AdvisorChatPanel } from "../../components/storefront/AdvisorChatPanel";
import { advisorShoppingQuestions } from "../../components/storefront/advisorPrompts";
import { paths } from "../../routes/paths";
import "../../styles/ai-advisor.css";

const advisorGuide = [
  { icon: <CompassOutlined />, title: "Bạn chơi ở trình độ nào?", text: "Mới chơi, phong trào hay thi đấu." },
  { icon: <ThunderboltOutlined />, title: "Lối chơi bạn hướng đến", text: "Tấn công, phòng thủ hoặc công thủ toàn diện." },
  { icon: <DollarOutlined />, title: "Khoảng ngân sách", text: "Cho biết mức giá để thu hẹp lựa chọn." },
];

export function AiAdvisorPage() {
  return (
    <section className="store-advisor-page">
      <SeoHead
        title="Tư vấn dụng cụ cầu lông | Badminton Shop"
        description="Mô tả trình độ, lối chơi và ngân sách để nhận gợi ý vợt, giày và phụ kiện cầu lông có kèm nguồn sản phẩm khi dịch vụ tư vấn sẵn sàng."
        canonicalPath={paths.aiAdvisor}
      />
      <div className="store-container">
        <header className="advisor-page-heading">
          <span className="advisor-eyebrow"><RobotOutlined /> Trợ lý mua sắm</span>
          <h1>Tư vấn dụng cụ cầu lông</h1>
          <p>Cho biết trình độ, lối chơi và ngân sách để nhận gợi ý có kèm nguồn sản phẩm từ hệ thống.</p>
        </header>

        <div className="advisor-workspace">
          <AdvisorChatPanel />
          <aside className="advisor-guide" aria-labelledby="advisor-guide-title">
            <span className="advisor-guide-kicker">Mẹo hỏi hiệu quả</span>
            <h2 id="advisor-guide-title">Càng cụ thể,<br />gợi ý càng sát</h2>
            <p>Chỉ cần kết hợp ba thông tin sau trong một câu hỏi:</p>
            <ol>
              {advisorGuide.map((item) => (
                <li key={item.title}>
                  <span>{item.icon}</span>
                  <div><strong>{item.title}</strong><small>{item.text}</small></div>
                </li>
              ))}
            </ol>
            <details className="advisor-question-library">
              <summary>Câu hỏi thực tế để bắt đầu</summary>
              <ul>{advisorShoppingQuestions.map((question) => <li key={question}>{question}</li>)}</ul>
            </details>
            <Link to={paths.products}>Tự khám phá toàn bộ sản phẩm →</Link>
          </aside>
        </div>
      </div>
    </section>
  );
}
