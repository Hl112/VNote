import type { MeetingAnalysis, TurnChannel } from '@shared/types';

export interface DemoTurn {
  channel: TurnChannel;
  speaker: string;
  sourceLang: 'vi' | 'en';
  original: string;
  translation: string;
}

export const DEMO_TITLE = 'Demo: Triển khai thanh toán Q1 — Northwind';

export const DEMO_SCRIPT: DemoTurn[] = [
  {
    channel: 'system',
    speaker: 'Đối tác',
    sourceLang: 'en',
    original: "Thanks for joining, An. I'd like to align on the rollout timeline for the new checkout feature.",
    translation: 'Cảm ơn An đã tham gia. Tôi muốn thống nhất tiến độ triển khai tính năng thanh toán mới.'
  },
  {
    channel: 'mic',
    speaker: 'Bạn',
    sourceLang: 'vi',
    original: 'Cảm ơn Alex. Phía chúng tôi đã hoàn tất phần tích hợp cổng thanh toán và đang chờ kiểm thử bảo mật.',
    translation: 'Thanks, Alex. Our team has finished integrating the payment gateway and is waiting for the security testing.'
  },
  {
    channel: 'system',
    speaker: 'Đối tác',
    sourceLang: 'en',
    original: 'Great. When can your team deliver the security test report? Our launch review is on January 15th.',
    translation: 'Tuyệt. Khi nào đội của bạn có thể gửi báo cáo kiểm thử bảo mật? Buổi đánh giá ra mắt của chúng tôi là ngày 15 tháng 1.'
  },
  {
    channel: 'mic',
    speaker: 'Bạn',
    sourceLang: 'vi',
    original: 'Chúng tôi dự kiến có báo cáo vào ngày 8 tháng 1, trước buổi đánh giá một tuần.',
    translation: "We expect to have the report on January 8th, one week before the review."
  },
  {
    channel: 'system',
    speaker: 'Đối tác',
    sourceLang: 'en',
    original: 'Perfect. One concern: the current refund flow only supports USD. Will you support VND at launch?',
    translation: 'Tuyệt. Một điểm cần lưu ý: quy trình hoàn tiền hiện chỉ hỗ trợ USD. Các bạn có hỗ trợ VND khi ra mắt không?'
  },
  {
    channel: 'mic',
    speaker: 'Bạn',
    sourceLang: 'vi',
    original: 'Hiện tại chúng tôi chưa hỗ trợ hoàn tiền bằng VND. Để tôi kiểm tra lại với đội kỹ thuật và phản hồi trước thứ Sáu.',
    translation: "We don't support VND refunds yet. Let me check with our engineering team and get back to you by Friday."
  },
  {
    channel: 'system',
    speaker: 'Đối tác',
    sourceLang: 'en',
    original: 'Thanks. Also, can we agree that the pilot will start with 10% of users in Ho Chi Minh City?',
    translation: 'Cảm ơn. Ngoài ra, chúng ta có thể thống nhất thí điểm bắt đầu với 10% người dùng tại Thành phố Hồ Chí Minh không?'
  },
  {
    channel: 'mic',
    speaker: 'Bạn',
    sourceLang: 'vi',
    original: 'Đồng ý. Chúng ta sẽ thí điểm với 10% người dùng tại TP.HCM trong hai tuần đầu.',
    translation: 'Agreed. We will pilot with 10% of users in Ho Chi Minh City for the first two weeks.'
  },
  {
    channel: 'system',
    speaker: 'Đối tác',
    sourceLang: 'en',
    original: 'Sounds good. Could you share your contingency plan if the security review finds critical issues?',
    translation: 'Nghe hợp lý. Bạn có thể chia sẻ kế hoạch dự phòng nếu đánh giá bảo mật phát hiện lỗi nghiêm trọng không?'
  },
  {
    channel: 'mic',
    speaker: 'Bạn',
    sourceLang: 'vi',
    original:
      'Nếu có lỗi nghiêm trọng, chúng tôi sẽ hoãn ra mắt một tuần và ưu tiên khắc phục trước khi thí điểm. Tôi sẽ gửi kế hoạch dự phòng chi tiết trước ngày 10 tháng 1.',
    translation:
      "If there are critical issues, we'll delay the launch by one week and fix them before the pilot. I'll send the detailed contingency plan before January 10th."
  },
  {
    channel: 'system',
    speaker: 'Đối tác',
    sourceLang: 'en',
    original: 'Great. Please also confirm whether the refund flow can be included in phase two.',
    translation: 'Tuyệt. Vui lòng cũng xác nhận liệu quy trình hoàn tiền có thể được đưa vào giai đoạn hai không.'
  },
  {
    channel: 'mic',
    speaker: 'Bạn',
    sourceLang: 'vi',
    original: 'Vâng, tôi sẽ xác nhận phạm vi giai đoạn hai cùng đội kỹ thuật và cập nhật trong buổi họp tiếp theo.',
    translation: "Yes, I'll confirm the phase-two scope with our engineering team and update you at our next meeting."
  }
];

export const MOCK_ANALYSES: MeetingAnalysis[] = [
  {
    summary:
      'Hai bên bắt đầu thống nhất tiến độ triển khai tính năng thanh toán (checkout) mới. Phía bạn đã hoàn tất tích hợp cổng thanh toán và đang chờ kết quả kiểm thử bảo mật.',
    keyPoints: [
      'Mục tiêu cuộc họp: thống nhất tiến độ ra mắt tính năng checkout mới.',
      'Phía bạn đã hoàn tất tích hợp cổng thanh toán.',
      'Đang chờ kiểm thử bảo mật trước khi ra mắt.'
    ],
    decisions: [],
    actionItems: [{ task: 'Hoàn tất kiểm thử bảo mật cho cổng thanh toán', owner: 'Bạn', deadline: 'Chưa rõ' }],
    openQuestions: [
      'Mốc thời gian cụ thể để có báo cáo kiểm thử bảo mật là khi nào?',
      'Buổi đánh giá ra mắt (launch review) diễn ra vào ngày nào?'
    ],
    suggestions: [
      {
        id: 'demo-1-a',
        kind: 'ask',
        priority: 'high',
        title: 'Hỏi rõ mốc đánh giá ra mắt',
        detail: 'Đối tác chưa nêu ngày launch review. Biết deadline sẽ giúp bạn chốt tiến độ kiểm thử bảo mật.',
        sayThis: 'When is the launch review scheduled? We want to make sure our security report arrives in time.'
      },
      {
        id: 'demo-1-b',
        kind: 'follow_up',
        priority: 'medium',
        title: 'Chốt ngày gửi báo cáo bảo mật',
        detail: 'Nêu rõ thời điểm giao báo cáo để hai bên cùng theo dõi và tránh trễ hẹn.',
        sayThis: "We'll confirm the exact delivery date for the security test report by the end of this call."
      }
    ]
  },
  {
    summary:
      'Hai bên đã thống nhất mốc báo cáo kiểm thử bảo mật (08/01) và ghi nhận một điểm nghẽn: quy trình hoàn tiền hiện chỉ hỗ trợ USD, chưa hỗ trợ VND. Phía bạn sẽ kiểm tra lại khả năng hỗ trợ hoàn tiền VND với đội kỹ thuật và phản hồi trước thứ Sáu.',
    keyPoints: [
      'Báo cáo kiểm thử bảo mật dự kiến hoàn thành ngày 08/01.',
      'Launch review của Northwind diễn ra ngày 15/01.',
      'Quy trình hoàn tiền hiện chỉ hỗ trợ USD.',
      'Khả năng hỗ trợ hoàn tiền VND khi ra mắt vẫn đang được kiểm tra.'
    ],
    decisions: [],
    actionItems: [
      { task: 'Gửi báo cáo kiểm thử bảo mật', owner: 'Bạn', deadline: '08/01' },
      { task: 'Kiểm tra với đội kỹ thuật khả năng hỗ trợ hoàn tiền VND và phản hồi Northwind', owner: 'Bạn', deadline: 'Thứ Sáu' }
    ],
    openQuestions: [
      'Quy trình hoàn tiền có hỗ trợ VND ngay khi ra mắt không?',
      'Nếu chưa hỗ trợ VND, có thể bổ sung ở giai đoạn nào?'
    ],
    suggestions: [
      {
        id: 'demo-2-a',
        kind: 'answer',
        priority: 'high',
        title: 'Trả lời về hoàn tiền VND',
        detail: 'Đối tác đang chờ câu trả lời về hỗ trợ VND. Hãy xác nhận sẽ kiểm tra và nêu mốc phản hồi rõ ràng.',
        sayThis: "We don't support VND refunds yet. I'll check with our engineering team and get back to you by Friday."
      },
      {
        id: 'demo-2-b',
        kind: 'ask',
        priority: 'high',
        title: 'Hỏi mức độ bắt buộc của hoàn tiền VND',
        detail: 'Làm rõ đây là điều kiện bắt buộc khi ra mắt hay chỉ là mong muốn để lên kế hoạch phạm vi.',
        sayThis: 'Is VND refund support a hard requirement for launch, or could it follow in a later phase?'
      },
      {
        id: 'demo-2-c',
        kind: 'risk',
        priority: 'medium',
        title: 'Ghi nhận rủi ro phạm vi',
        detail: 'Nếu VND refund là bắt buộc, tiến độ ra mắt có thể bị ảnh hưởng. Cần đánh giá sớm thay vì chờ đến buổi review.',
        sayThis: ''
      },
      {
        id: 'demo-2-d',
        kind: 'follow_up',
        priority: 'medium',
        title: 'Chốt mốc phản hồi trước thứ Sáu',
        detail: 'Ấn định thời hạn phản hồi để đối tác không phải hỏi lại.',
        sayThis: ''
      }
    ]
  },
  {
    summary:
      'Hai bên đã đồng ý thí điểm với 10% người dùng tại TP.HCM trong hai tuần đầu và thống nhất phương án dự phòng nếu kiểm thử bảo mật phát hiện lỗi nghiêm trọng. Northwind vừa đề nghị xác nhận liệu hoàn tiền VND có thể nằm trong giai đoạn hai; phía bạn sẽ kiểm tra với đội kỹ thuật.',
    keyPoints: [
      'Thí điểm: 10% người dùng tại TP.HCM trong hai tuần đầu.',
      'Nếu có lỗi bảo mật nghiêm trọng, hoãn ra mắt một tuần để khắc phục trước khi thí điểm.',
      'Kế hoạch dự phòng chi tiết sẽ gửi trước ngày 10/01.',
      'Hoàn tiền VND hiện chưa được hỗ trợ; khả năng đưa vào giai đoạn hai đang được xác nhận.'
    ],
    decisions: [
      'Thí điểm với 10% người dùng tại TP.HCM trong hai tuần đầu.',
      'Hoãn ra mắt một tuần nếu phát hiện lỗi bảo mật nghiêm trọng.'
    ],
    actionItems: [
      { task: 'Gửi kế hoạch dự phòng chi tiết', owner: 'Bạn', deadline: 'Trước 10/01' },
      { task: 'Xác nhận với đội kỹ thuật việc đưa hoàn tiền VND vào giai đoạn hai', owner: 'Bạn', deadline: 'Chưa rõ' },
      { task: 'Kiểm tra khả năng hỗ trợ hoàn tiền VND và phản hồi', owner: 'Bạn', deadline: 'Thứ Sáu' }
    ],
    openQuestions: [
      'Hoàn tiền VND có nằm trong phạm vi giai đoạn hai không?',
      "Tiêu chí nào được coi là 'lỗi bảo mật nghiêm trọng' để kích hoạt hoãn ra mắt?"
    ],
    suggestions: [
      {
        id: 'demo-3-a',
        kind: 'answer',
        priority: 'high',
        title: 'Xác nhận phạm vi hoàn tiền VND',
        detail: 'Đối tác vừa hỏi hoàn tiền VND có thể làm ở giai đoạn hai không. Hãy trả lời thẳng và hẹn mốc xác nhận cụ thể.',
        sayThis:
          "I'll confirm with our engineering team whether VND refunds can be included in phase two, and update you at our next meeting."
      },
      {
        id: 'demo-3-b',
        kind: 'clarify',
        priority: 'high',
        title: 'Làm rõ tiêu chí lỗi nghiêm trọng',
        detail: 'Cần thống nhất thế nào là lỗi bảo mật nghiêm trọng để tránh tranh cãi khi phải quyết định hoãn ra mắt.',
        sayThis: "Before we finalize the contingency plan, let's define what counts as a critical security issue."
      },
      {
        id: 'demo-3-c',
        kind: 'follow_up',
        priority: 'medium',
        title: 'Chốt mốc gửi kế hoạch dự phòng',
        detail: 'Bạn đã hẹn trước 10/01. Xác nhận lại mốc này để đối tác yên tâm.',
        sayThis: "You'll receive the detailed contingency plan by January 10th."
      },
      {
        id: 'demo-3-d',
        kind: 'risk',
        priority: 'medium',
        title: 'Rủi ro tiến độ từ kiểm thử bảo mật',
        detail: 'Nếu báo cáo ngày 08/01 phát hiện lỗi nghiêm trọng, launch review ngày 15/01 có thể phải dời.',
        sayThis: ''
      }
    ]
  },
  {
    summary:
      'Hai bên đã thống nhất kế hoạch ra mắt tính năng thanh toán mới: báo cáo kiểm thử bảo mật dự kiến ngày 08/01, launch review ngày 15/01, thí điểm 10% người dùng tại TP.HCM trong hai tuần đầu. Hai bên đã thống nhất phương án dự phòng nếu có lỗi bảo mật nghiêm trọng và để ngỏ khả năng bổ sung hoàn tiền VND; phía bạn sẽ xác nhận phạm vi giai đoạn hai với đội kỹ thuật.',
    keyPoints: [
      'Báo cáo kiểm thử bảo mật dự kiến hoàn thành ngày 08/01, trước launch review ngày 15/01 một tuần.',
      'Thí điểm: 10% người dùng tại TP.HCM trong hai tuần đầu.',
      'Kế hoạch dự phòng: hoãn ra mắt một tuần nếu phát hiện lỗi bảo mật nghiêm trọng.',
      'Quy trình hoàn tiền hiện chỉ hỗ trợ USD; khả năng hỗ trợ VND và đưa vào giai đoạn hai chưa được xác nhận.',
      'Phía bạn sẽ kiểm tra lại với đội kỹ thuật và phản hồi trước thứ Sáu.'
    ],
    decisions: [
      'Thí điểm với 10% người dùng tại TP.HCM trong hai tuần đầu.',
      'Nếu có lỗi bảo mật nghiêm trọng, hoãn ra mắt một tuần và ưu tiên khắc phục trước khi thí điểm.',
      'Báo cáo kiểm thử bảo mật dự kiến gửi ngày 08/01; launch review diễn ra ngày 15/01.'
    ],
    actionItems: [
      { task: 'Gửi báo cáo kiểm thử bảo mật', owner: 'Bạn', deadline: '08/01' },
      { task: 'Gửi kế hoạch dự phòng chi tiết', owner: 'Bạn', deadline: 'Trước 10/01' },
      { task: 'Kiểm tra khả năng hỗ trợ hoàn tiền VND và phản hồi Northwind', owner: 'Bạn', deadline: 'Thứ Sáu' },
      { task: 'Xác nhận phạm vi hoàn tiền VND cho giai đoạn hai', owner: 'Bạn', deadline: 'Trước buổi họp tiếp theo' },
      { task: "Thống nhất tiêu chí 'lỗi bảo mật nghiêm trọng' trong kế hoạch dự phòng", owner: 'Hai bên', deadline: 'Chưa rõ' }
    ],
    openQuestions: [
      'Hoàn tiền VND có được đưa vào giai đoạn hai không?',
      "Tiêu chí cụ thể của 'lỗi bảo mật nghiêm trọng' là gì?",
      'Ngày họp tiếp theo để cập nhật phạm vi giai đoạn hai là khi nào?'
    ],
    suggestions: [
      {
        id: 'demo-4-a',
        kind: 'follow_up',
        priority: 'high',
        title: 'Gửi email tóm tắt cho Northwind',
        detail: 'Chốt lại các mốc 08/01, 10/01, 15/01 và hai việc còn mở (hoàn tiền VND, tiêu chí lỗi nghiêm trọng) để tránh hiểu nhầm.',
        sayThis: "Thank you, Alex. I'll send a short recap with the key dates and open items right after this call."
      },
      {
        id: 'demo-4-b',
        kind: 'follow_up',
        priority: 'high',
        title: 'Xác nhận phạm vi hoàn tiền VND',
        detail: 'Đối tác đã hỏi về hoàn tiền VND hai lần. Cần câu trả lời chính thức trước cuộc họp tiếp theo.',
        sayThis: ''
      },
      {
        id: 'demo-4-c',
        kind: 'risk',
        priority: 'medium',
        title: 'Định nghĩa tiêu chí lỗi nghiêm trọng',
        detail: "Đưa tiêu chí vào kế hoạch dự phòng gửi trước 10/01 để hai bên thống nhất cách kích hoạt hoãn ra mắt.",
        sayThis: ''
      },
      {
        id: 'demo-4-d',
        kind: 'ask',
        priority: 'medium',
        title: 'Đề xuất lịch họp tiếp theo',
        detail: 'Chủ động hẹn buổi cập nhật sau khi có báo cáo bảo mật để chốt phạm vi giai đoạn hai.',
        sayThis: 'Can we schedule a follow-up before January 15th to review the security report and phase-two scope?'
      }
    ]
  }
];

export function pickMockAnalysis(turnCount: number): MeetingAnalysis {
  if (turnCount >= 12) return MOCK_ANALYSES[3];
  if (turnCount >= 9) return MOCK_ANALYSES[2];
  if (turnCount >= 4) return MOCK_ANALYSES[1];
  return MOCK_ANALYSES[0];
}

export function mockFinalAnalysis(): MeetingAnalysis {
  return MOCK_ANALYSES[MOCK_ANALYSES.length - 1];
}
