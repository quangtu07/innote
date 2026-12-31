import type { UiLocale } from "../i18n/shared";
export interface ReleaseContent {
  title:string; subtitle:string; close:string; done:string; once:string;
  items:{title:string;detail:string}[];
}
// Per-version notes are preserved so upgrade notices describe the installed build.
export const releaseNotes: Record<string,Record<UiLocale,ReleaseContent>> = {
  "0.8.5": {
    vi:{title:"Có gì mới trong Innote?",subtitle:"Phụ đề linh hoạt hơn, ghi chép thuận tiện hơn.",close:"Đóng thông báo cập nhật",done:"Đã hiểu",once:"Chỉ tự động hiện một lần cho phiên bản này.",items:[
      {title:"Phụ đề theo cách bạn cần",detail:"Xem lời gốc hoặc dịch sang ngôn ngữ khác. Bật song ngữ, kéo hộp phụ đề, đổi kích thước và tùy chỉnh màu nền trong Cài đặt."},
      {title:"Chọn AI riêng cho từng tác vụ",detail:"Lưu nhiều cấu hình API, chọn model và mức Nhanh, Cân bằng hoặc Chính xác. Dự phòng chỉ dùng cấu hình bạn đã chọn."},
      {title:"Theo dõi cuộc họp liền mạch",detail:"Khi đang ghi, bản chép hiện thành một đoạn nối tiếp. Kết thúc phiên mới hiện từng đoạn có mốc thời gian để nghe lại và sửa."},
      {title:"Bộ cài nhẹ hơn",detail:"Moonshine có sẵn để chép lời trên máy. Đã bỏ PhoWhisper khỏi bộ cài; các cuộc họp và cấu hình API đã lưu vẫn được giữ lại."},
    ]},
    en:{title:"What’s new in Innote?",subtitle:"More flexible captions and smoother meeting notes.",close:"Close update notes",done:"Got it",once:"Shown automatically once for this version.",items:[
      {title:"Captions your way",detail:"Read the original speech or translate it. Enable bilingual captions, drag and resize the window, and customize its background in Settings."},
      {title:"Choose AI for each task",detail:"Save multiple API profiles and choose models with Fast, Balanced or Accurate processing. Fallback uses only the profile you selected."},
      {title:"Follow meetings continuously",detail:"While recording, the transcript flows as one paragraph. After ending, timestamped segments are available for listening and editing."},
      {title:"A smaller installer",detail:"Moonshine is included for on-device transcription. PhoWhisper is no longer bundled; saved meetings and API profiles are preserved."},
    ]},
    ko:{title:"Innote의 새로운 기능",subtitle:"더 유연한 자막과 편리한 회의 기록을 만나보세요.",close:"업데이트 안내 닫기",done:"확인",once:"이 버전에서 한 번만 자동으로 표시됩니다.",items:[
      {title:"원하는 방식으로 자막 보기",detail:"원문 또는 번역을 보고 이중 언어 자막을 켤 수 있습니다. 자막 창을 이동하거나 크기를 조절하고 설정에서 배경을 바꾸세요."},
      {title:"작업별 AI 선택",detail:"여러 API 설정과 모델을 저장하고 빠르게, 균형, 정확도 우선 처리를 선택하세요. 미리 선택한 설정만 대체 경로로 사용합니다."},
      {title:"끊김 없이 회의 내용 읽기",detail:"녹음 중에는 기록이 한 문단으로 이어집니다. 종료 후에는 시간별 구간을 듣고 수정할 수 있습니다."},
      {title:"더 가벼운 설치 파일",detail:"기기 내 음성 인식용 Moonshine이 포함됩니다. PhoWhisper는 제외되며 저장된 회의와 API 설정은 유지됩니다."},
    ]},
    zh:{title:"Innote 更新了什么？",subtitle:"更灵活的字幕，更方便的会议记录。",close:"关闭更新说明",done:"知道了",once:"此版本仅自动显示一次。",items:[
      {title:"按需显示字幕",detail:"查看原文或翻译，开启双语字幕，拖动和调整字幕窗口大小，并在设置中自定义背景。"},
      {title:"为每项任务选择 AI",detail:"保存多个 API 配置，选择模型及快速、均衡或准确优先模式。仅使用您选定的备用配置。"},
      {title:"连贯地阅读会议内容",detail:"录音时，转录文本连续显示为一个段落。结束后，可按时间段回听和编辑。"},
      {title:"更轻量的安装包",detail:"内置 Moonshine，支持本机转录。不再捆绑 PhoWhisper；已保存的会议和 API 配置仍会保留。"},
    ]},
  },
};
releaseNotes["0.8.6"]=releaseNotes["0.8.5"];
releaseNotes["0.8.7"]={
  "vi": {
    "title": "Có gì mới trong Innote?",
    "subtitle": "Mẫu cấu hình rõ ràng hơn, phụ đề dễ dùng hơn.",
    "close": "Đóng thông báo cập nhật",
    "done": "Đã hiểu",
    "once": "Chỉ tự động hiện một lần cho phiên bản này.",
    "items": [
      {
        "title": "Mẫu riêng cho cuộc họp và chỉ phụ đề",
        "detail": "Lưu model, ngôn ngữ, mức xử lý và kiểu hộp phụ đề thành mẫu. Bấm Áp mẫu để sử dụng và nhận xác nhận; tùy chỉnh phiên không sửa mẫu gốc."
      },
      {
        "title": "Chỉnh chữ ngay tại màn hình sử dụng",
        "detail": "Cỡ chữ, căn chữ, màu chữ/nền, song ngữ và trong suốt luôn hiện sẵn trong Cuộc họp và Chỉ phụ đề. Áp mẫu sẽ cập nhật các ô để dễ đối chiếu."
      },
      {
        "title": "Sửa bản dịch trong cuộc họp",
        "detail": "Bật hoặc tắt hộp phụ đề trong lúc ghi. Bản chép và bản dịch đã chọn vẫn được lưu khi ẩn hộp; sửa trường hợp cột bản dịch hiện lại lời gốc."
      },
      {
        "title": "Hộp nổi và thanh bên gọn hơn",
        "detail": "Câu dài hiện lần lượt trong kích thước hộp đã chọn. Phụ đề song ngữ chuyển phần gốc/dịch cùng nhau. Thanh bên có thể thu gọn và vẫn giữ liên kết tác giả."
      }
    ]
  },
  "en": {
    "title": "What’s new in Innote?",
    "subtitle": "Clearer presets and easier-to-use captions.",
    "close": "Close update notes",
    "done": "Got it",
    "once": "Shown automatically once for this version.",
    "items": [
      {
        "title": "Separate meeting and caption-only presets",
        "detail": "Save models, languages, processing levels and caption appearance. Apply a preset with confirmation; session edits keep the saved preset unchanged."
      },
      {
        "title": "Appearance controls where you use captions",
        "detail": "Font size, alignment, text/background colors, bilingual mode and transparency stay expanded on the meeting and caption-only screens. Applying a preset updates these controls."
      },
      {
        "title": "More reliable meeting translations",
        "detail": "Toggle the caption window while recording. Selected transcripts and translations continue to be saved when the window is hidden. Fixed source text appearing in the translation column."
      },
      {
        "title": "A tidier overlay and sidebar",
        "detail": "Long captions advance within your chosen window size. Original and translated pages advance together in bilingual mode. Collapse the sidebar while keeping author contact links available."
      }
    ]
  },
  "ko": {
    "title": "Innote의 새로운 기능",
    "subtitle": "더 명확한 프리셋과 편리한 자막을 만나보세요.",
    "close": "업데이트 안내 닫기",
    "done": "확인",
    "once": "이 버전에서 한 번만 자동으로 표시됩니다.",
    "items": [
      {
        "title": "회의와 자막 전용 프리셋",
        "detail": "모델, 언어, 처리 수준과 자막 모양을 프리셋으로 저장하세요. 적용 결과를 확인할 수 있으며 세션에서 수정해도 저장된 프리셋은 바뀌지 않습니다."
      },
      {
        "title": "사용 화면에서 바로 자막 모양 변경",
        "detail": "회의와 자막 전용 화면에서 글자 크기, 정렬, 글자·배경색, 이중 언어와 투명도를 항상 펼쳐 표시합니다. 프리셋을 적용하면 각 값이 함께 바뀝니다."
      },
      {
        "title": "회의 번역 오류 수정",
        "detail": "녹음 중 자막 창을 켜거나 끌 수 있습니다. 창을 숨겨도 선택한 전사와 번역은 계속 저장됩니다. 번역 열에 원문이 다시 표시되는 문제를 수정했습니다."
      },
      {
        "title": "간결한 자막 창과 사이드바",
        "detail": "긴 자막을 선택한 창 크기 안에서 나누어 표시하고 이중 언어의 원문과 번역을 함께 넘깁니다. 사이드바를 접을 수 있으며 작성자 연락 링크도 유지됩니다."
      }
    ]
  },
  "zh": {
    "title": "Innote 更新了什么？",
    "subtitle": "更清晰的预设，更方便的字幕。",
    "close": "关闭更新说明",
    "done": "知道了",
    "once": "此版本仅自动显示一次。",
    "items": [
      {
        "title": "会议与仅字幕模式分别保存预设",
        "detail": "保存模型、语言、处理级别及字幕外观。应用预设后显示确认；修改当前会话不会更改已保存的预设。"
      },
      {
        "title": "在使用字幕的页面直接调整外观",
        "detail": "会议和仅字幕页面始终展开字号、对齐、文字与背景颜色、双语和透明选项。应用预设后可直接核对各项数值。"
      },
      {
        "title": "修复会议翻译显示",
        "detail": "录音时可开关字幕窗口。隐藏窗口后，选定的转录与翻译仍会继续保存；修复翻译栏重复显示原文的问题。"
      },
      {
        "title": "更简洁的悬浮字幕与侧边栏",
        "detail": "长字幕在选定的窗口大小内分段显示，双语模式下原文与译文同步翻页。侧边栏可以折叠，并保留作者联系链接。"
      }
    ]
  }
};


releaseNotes["0.8.8"]={
  "vi": {
    "title": "Có gì mới trong Innote?",
    "subtitle": "Chọn AI dễ hơn, nghe lại bản thu để hiệu chỉnh.",
    "close": "Đóng thông báo cập nhật",
    "done": "Đã hiểu",
    "once": "Chỉ tự động hiện một lần cho phiên bản này.",
    "items": [
      {
        "title": "Soniox v6 cho cuộc họp và phụ đề",
        "detail": "Cập nhật model realtime lên v6. Khi dùng Soniox trong cuộc họp, bản chép và phụ đề dùng chung luồng âm thanh; lời gốc và bản dịch được lưu riêng."
      },
      {
        "title": "Chọn Groq và model rõ ràng hơn",
        "detail": "Cấu hình Groq đã lưu xuất hiện trong Cuộc họp, Chỉ phụ đề và Mẫu cấu hình. Chọn Whisper cho lời gốc; tên model có kèm tên cấu hình để phân biệt nhiều API key."
      },
      {
        "title": "Hiệu chỉnh bằng file ghi âm",
        "detail": "Sau khi kết thúc, bấm Hiệu chỉnh để model nghe lại bản thu và tạo Bản hiệu chỉnh riêng. Mặc định Moonshine Việt/Anh; phiên đa ngôn ngữ dùng Nemotron đã tải. Có thể đổi sang Groq hoặc Soniox async."
      },
      {
        "title": "Mẫu gọn hơn, chọn AI khi cần",
        "detail": "Mẫu chỉ cấu hình chép lời và phụ đề khi đang ghi. Bấm Hiệu chỉnh hoặc Tóm tắt để chọn model và dự phòng cho lần chạy đó. Tóm tắt có thể dùng Bản gốc hoặc Bản hiệu chỉnh; dữ liệu cũ được giữ nguyên."
      }
    ]
  },
  "en": {
    "title": "What’s new in Innote?",
    "subtitle": "Clearer AI choices and correction from your recording.",
    "close": "Close update notes",
    "done": "Got it",
    "once": "Shown automatically once for this version.",
    "items": [
      {
        "title": "Soniox v6 for meetings and captions",
        "detail": "The realtime model is updated to v6. Soniox meeting transcripts and captions share one audio stream; original text and translations are saved separately."
      },
      {
        "title": "Clearer Groq and model selection",
        "detail": "Saved Groq profiles are available in Meetings, Captions only and Presets. Choose Whisper for original speech; model labels include profile names to distinguish multiple API keys."
      },
      {
        "title": "Correct from the recorded audio",
        "detail": "After ending, choose Correction to transcribe the recording into a separate corrected transcript. Defaults use Vietnamese/English Moonshine or downloaded Nemotron for multilingual meetings. Groq and Soniox async remain selectable."
      },
      {
        "title": "Simpler presets, AI choices when needed",
        "detail": "Presets configure live transcription and captions. Choose a model and optional backup when opening Correction or Summary. Summaries can use the original or corrected transcript; existing data is preserved."
      }
    ]
  },
  "ko": {
    "title": "Innote의 새로운 기능",
    "subtitle": "더 명확한 AI 선택과 녹음 기반 교정.",
    "close": "업데이트 안내 닫기",
    "done": "확인",
    "once": "이 버전에서 한 번만 자동으로 표시됩니다.",
    "items": [
      {
        "title": "회의와 자막용 Soniox v6",
        "detail": "실시간 모델을 v6로 업데이트했습니다. Soniox 회의 전사와 자막은 하나의 오디오 스트림을 공유하며 원문과 번역을 따로 저장합니다."
      },
      {
        "title": "더 명확한 Groq와 모델 선택",
        "detail": "저장된 Groq 설정을 회의, 자막 전용, 프리셋에서 선택할 수 있습니다. 원문 전사에는 Whisper를 사용하고 모델 이름 앞에 설정 이름을 표시합니다."
      },
      {
        "title": "녹음 파일로 전사 교정",
        "detail": "회의 종료 후 교정을 눌러 녹음을 다시 인식하고 별도의 교정본을 만듭니다. 베트남어·영어는 Moonshine, 다국어 회의는 다운로드한 Nemotron이 기본입니다. Groq 또는 Soniox async로 바꿀 수 있습니다."
      },
      {
        "title": "간결한 프리셋과 작업별 AI 선택",
        "detail": "프리셋은 실시간 전사와 자막만 설정합니다. 교정 또는 요약을 열 때 모델과 선택적 대체 모델을 고르세요. 요약에는 원본이나 교정본을 사용할 수 있으며 기존 데이터는 유지됩니다."
      }
    ]
  },
  "zh": {
    "title": "Innote 更新了什么？",
    "subtitle": "更清晰的 AI 选择，直接听录音校正转录。",
    "close": "关闭更新说明",
    "done": "知道了",
    "once": "此版本仅自动显示一次。",
    "items": [
      {
        "title": "会议与字幕升级 Soniox v6",
        "detail": "实时模型升级至 v6。Soniox 会议转录和字幕共用一路音频，原文与译文分别保存。"
      },
      {
        "title": "更清晰地选择 Groq 和模型",
        "detail": "已保存的 Groq 配置可在会议、仅字幕和预设中选择。原文转录可选 Whisper；模型名称包含配置名称，便于区分多个 API key。"
      },
      {
        "title": "根据录音文件校正转录",
        "detail": "结束会议后点击校正，重新识别录音并生成独立的校正版。越南语、英语默认使用 Moonshine，多语言会议使用已下载的 Nemotron；也可改选 Groq 或 Soniox async。"
      },
      {
        "title": "精简预设，按需选择 AI",
        "detail": "预设只配置录音中的转录和字幕。打开校正或摘要时再选择模型及可选备用模型。摘要可使用原文或校正版，已有数据保持不变。"
      }
    ]
  }
};
releaseNotes["0.8.9"]={
  vi:{title:"Có gì mới trong Innote?",subtitle:"Cuộc họp được lưu riêng, dễ tìm và dễ chia sẻ hơn.",close:"Đóng thông báo cập nhật",done:"Đã hiểu",once:"Chỉ tự động hiện một lần cho phiên bản này.",items:[
    {title:"Chọn nơi lưu cuộc họp",detail:"Innote tự tạo thư mục Innote Meetings trong thư mục cá nhân. Bạn có thể đổi nơi lưu tại Cài đặt, kể cả sang ổ khác; các cuộc họp cũ giữ nguyên vị trí."},
    {title:"Mỗi cuộc họp có thư mục riêng",detail:"Tên thư mục có ngày, giờ và tên cuộc họp. Bản ghi âm, bản chép gốc, bản dịch, bản hiệu chỉnh và tóm tắt được lưu cùng nhau khi có; cấu hình và API key nằm riêng."},
    {title:"Dễ đọc và đưa nội dung cho AI",detail:"Mở tệp ĐỌC TÔI TRƯỚC để biết từng bản dùng làm gì. Dùng Markdown để đọc hoặc chia sẻ; meeting.json dành cho phần mềm và AI phân tích, không chứa API key."},
    {title:"Thu gọn cài đặt phụ đề khi đang ghi",detail:"Bấm lại Cài đặt phụ đề hoặc nút × Thu gọn để đóng khung. Các tùy chỉnh được giữ và cuộc họp tiếp tục ghi bình thường."},
  ]},
  en:{title:"What’s new in Innote?",subtitle:"Meeting files are separate, easier to find and share.",close:"Close update notes",done:"Got it",once:"Shown automatically once for this version.",items:[
    {title:"Choose where meetings are saved",detail:"Innote creates an Innote Meetings folder in your user folder. Change the destination in Settings, including another drive; existing meetings stay where they are."},
    {title:"One folder for each meeting",detail:"Folder names include the date, time and meeting title. Available recordings, original transcripts, translations, corrections and summaries stay together; settings and API keys stay separate."},
    {title:"Readable files for people and AI",detail:"Open the read-me guide to identify each file. Use Markdown for reading and sharing, or meeting.json for software and AI analysis. It contains no API keys."},
    {title:"Collapse caption settings while recording",detail:"Click Caption settings again or use the × Collapse button. Your appearance choices are preserved and meeting recording continues."},
  ]},
  ko:{title:"Innote의 새로운 기능",subtitle:"회의 파일을 따로 저장하고 쉽게 찾아 공유하세요.",close:"업데이트 안내 닫기",done:"확인",once:"이 버전에서 한 번만 자동으로 표시됩니다.",items:[
    {title:"회의 저장 위치 선택",detail:"사용자 폴더에 Innote Meetings를 자동으로 만듭니다. 설정에서 다른 드라이브나 폴더로 변경할 수 있으며 기존 회의는 이동하지 않습니다."},
    {title:"회의마다 별도 폴더",detail:"폴더 이름에 날짜, 시간과 회의 제목을 표시합니다. 생성된 녹음, 원문, 번역, 교정본과 요약을 함께 저장하며 설정과 API 키는 따로 보관합니다."},
    {title:"사람과 AI가 읽을 수 있는 파일",detail:"안내 파일에서 각 파일의 용도를 확인하세요. Markdown은 읽기와 공유에, meeting.json은 소프트웨어와 AI 분석에 사용할 수 있습니다. API 키는 포함하지 않습니다."},
    {title:"녹음 중 자막 설정 접기",detail:"자막 설정을 다시 누르거나 × 접기 버튼을 사용하세요. 모양 설정은 유지되며 회의 녹음도 계속됩니다."},
  ]},
  zh:{title:"Innote 更新了什么？",subtitle:"会议文件独立保存，更容易查找和分享。",close:"关闭更新说明",done:"知道了",once:"此版本仅自动显示一次。",items:[
    {title:"选择会议保存位置",detail:"Innote 自动在用户文件夹中创建 Innote Meetings。可在设置中改用其他文件夹或磁盘；已有会议仍保留在原位置。"},
    {title:"每个会议一个文件夹",detail:"文件夹名称包含日期、时间和会议标题。已生成的录音、原文、译文、校正版与摘要保存在一起；设置和 API 密钥单独保存。"},
    {title:"方便阅读和交给 AI 分析",detail:"打开说明文件了解各文件用途。Markdown 适合阅读和分享，meeting.json 适合软件及 AI 分析，其中不含 API 密钥。"},
    {title:"录音时可收起字幕设置",detail:"再次点击字幕设置或使用 × 收起按钮。外观设置仍会保留，会议录音继续进行。"},
  ]},
};
releaseNotes["0.8.10"]={
  vi:{title:"Có gì mới trong Innote?",subtitle:"Tắt micro của bạn, vẫn ghi trọn cuộc họp.",close:"Đóng thông báo cập nhật",done:"Đã hiểu",once:"Chỉ tự động hiện một lần cho phiên bản này.",items:[
    {title:"Tắt micro khi đang họp",detail:"Bấm Tắt mic cạnh Phụ đề và Tạm dừng. Giọng bạn không vào bản thu và bản chép, nhưng âm thanh cuộc họp và phụ đề vẫn tiếp tục. Trạng thái Micro đang tắt hiện cạnh đồng hồ."},
    {title:"Tắt micro trước khi bắt đầu",detail:"Nút Tắt mic cạnh tên micro giúp bỏ ghi micro ngay từ đầu; bấm Bật mic để chọn lại đúng thiết bị cũ. Cách chọn Không thu trong danh sách vẫn giữ nguyên."},
    {title:"Bản thu không bị lệch",detail:"Khoảng tắt micro được ghi im lặng cùng độ dài, nên âm thanh cuộc họp, phụ đề và mốc thời gian sau khi bật lại vẫn khớp."},
  ]},
  en:{title:"What’s new in Innote?",subtitle:"Mute your microphone while the meeting keeps recording.",close:"Close update notes",done:"Got it",once:"Shown automatically once for this version.",items:[
    {title:"Mute your mic during a meeting",detail:"Click Mute mic next to Captions and Pause. Your voice stays out of the recording and transcript while meeting audio and captions continue. A Microphone muted label appears beside the timer."},
    {title:"Turn the mic off before starting",detail:"The Mute mic button beside the microphone name skips mic capture from the start; click Unmute mic to restore the previous device. The Do not capture choice remains available."},
    {title:"Audio stays aligned",detail:"Muted time is written as silence of the same length, so meeting audio, captions and timestamps line up again after you unmute."},
  ]},
  ko:{title:"Innote의 새로운 기능",subtitle:"회의 녹음은 계속하면서 내 마이크만 끌 수 있습니다.",close:"업데이트 안내 닫기",done:"확인",once:"이 버전에서 한 번만 자동으로 표시됩니다.",items:[
    {title:"회의 중 마이크 끄기",detail:"자막과 일시정지 옆의 마이크 끄기를 누르세요. 내 목소리는 녹음과 전사에서 빠지지만 회의 오디오와 자막은 계속됩니다. 타이머 옆에 마이크 꺼짐이 표시됩니다."},
    {title:"시작 전에 마이크 끄기",detail:"마이크 이름 옆의 마이크 끄기 버튼으로 처음부터 마이크를 녹음하지 않습니다. 마이크 켜기를 누르면 이전 장치로 돌아갑니다. 목록의 녹음 안 함 선택도 그대로입니다."},
    {title:"오디오 싱크 유지",detail:"마이크를 끈 구간은 같은 길이의 무음으로 기록되어 다시 켠 뒤에도 회의 오디오, 자막과 시간이 맞습니다."},
  ]},
  zh:{title:"Innote 更新了什么？",subtitle:"关闭你的麦克风，会议录音继续进行。",close:"关闭更新说明",done:"知道了",once:"此版本仅自动显示一次。",items:[
    {title:"会议中关闭麦克风",detail:"点击字幕和暂停旁的关闭麦克风。你的声音不会进入录音和转写，会议音频与字幕仍会继续。计时旁会显示麦克风已关闭。"},
    {title:"开始前关闭麦克风",detail:"麦克风名称旁的关闭麦克风按钮可从一开始就不录制麦克风；点击打开麦克风可恢复之前的设备。列表中的不录制选项仍然保留。"},
    {title:"录音不会错位",detail:"关闭麦克风的时段以相同时长的静音写入，因此重新打开后会议音频、字幕和时间轴仍然对齐。"},
  ]},
};
releaseNotes["0.8.11"]={
  vi:{title:"Có gì mới trong Innote?",subtitle:"Biết ai nói gì, vẫn tiếp tục làm việc trong lúc phân tích.",close:"Đóng thông báo cập nhật",done:"Đã hiểu",once:"Chỉ tự động hiện một lần cho phiên bản này.",items:[
    {title:"Biết ai nói đoạn nào",detail:"Bật Phân biệt người nói trước khi ghi hoặc chạy sau cuộc họp. Innote tách từng người trên máy, gán màu riêng; bạn có thể đổi tên, gộp, gán lại và hoàn tác."},
    {title:"Vẫn dùng được khi phân tích",detail:"Phân biệt người nói, tóm tắt và hiệu chỉnh chạy trong Tác vụ nền. Bạn có thể xem hoặc xuất bản gốc; kết quả người nói hiện trong Bản người nói riêng."},
    {title:"Xuất theo cách bạn cần",detail:"Chuyển giữa Bản gốc và Bản người nói trước khi tải. Tệp .md/.txt/.srt có thể kèm tên người nói; bản gốc và dữ liệu cũ vẫn được giữ nguyên."},
    {title:"Đổi thiết bị, không dừng cuộc họp",detail:"Đổi loa/tai nghe hoặc micro khi đang ghi. Nếu thiết bị bị rút, Innote báo và tự chuyển sang thiết bị còn dùng được khi có thể; âm thanh và transcript trước đó vẫn được giữ."},
  ]},
  en:{title:"What’s new in Innote?",subtitle:"Know who said what while analysis continues in the background.",close:"Close update notes",done:"Got it",once:"Shown automatically once for this version.",items:[
    {title:"Know who said what",detail:"Turn on Speaker labels before recording or run it after a meeting. Innote separates voices on your device and gives each person a color; rename, merge, reassign or undo labels."},
    {title:"Keep working while analysis runs",detail:"Speaker labels, summaries and corrections run in Background tasks. You can keep reading or exporting the original; speaker results open in a separate Speaker version."},
    {title:"Export the version you need",detail:"Switch between Original and Speaker versions before export. .md/.txt/.srt exports can include speaker names; the original and existing data stay unchanged."},
    {title:"Switch devices without ending the meeting",detail:"Change the speaker/headphones or microphone while recording. If a device is removed, Innote warns you and falls back to an available device when possible; earlier audio and transcript are kept."},
  ]},
  ko:{title:"Innote의 새로운 기능",subtitle:"누가 말했는지 확인하고 분석은 백그라운드에서 계속하세요.",close:"업데이트 안내 닫기",done:"확인",once:"이 버전에서 한 번만 자동으로 표시됩니다.",items:[
    {title:"누가 말했는지 구분",detail:"녹음 전에 화자 구분을 켜거나 회의 후 실행하세요. 기기에서 목소리를 분리하고 화자마다 색상을 지정합니다. 이름 변경, 병합, 재지정, 실행 취소가 가능합니다."},
    {title:"분석 중에도 계속 사용",detail:"화자 구분, 요약, 교정은 백그라운드 작업에서 실행됩니다. 원본을 계속 보거나 내보낼 수 있으며 화자 결과는 별도의 화자 버전으로 열립니다."},
    {title:"필요한 버전으로 내보내기",detail:"내보내기 전에 원본과 화자 버전을 전환하세요. .md/.txt/.srt에 화자 이름을 포함할 수 있으며 원본과 기존 데이터는 유지됩니다."},
    {title:"회의를 멈추지 않고 기기 전환",detail:"녹음 중 스피커/헤드폰 또는 마이크를 변경하세요. 기기가 제거되면 알림 후 가능한 경우 사용 가능한 기기로 자동 전환하며 이전 오디오와 기록은 유지됩니다."},
  ]},
  zh:{title:"Innote 更新了什么？",subtitle:"了解每段是谁说的，分析在后台继续。",close:"关闭更新说明",done:"知道了",once:"此版本仅自动显示一次。",items:[
    {title:"知道每段是谁说的",detail:"录音前开启说话人区分，或在会议结束后运行。Innote 在本机分离声音，为每个人分配颜色；可重命名、合并、重新分配或撤销。"},
    {title:"分析时仍可继续使用",detail:"说话人区分、摘要和校正在后台任务中运行。你可以继续查看或导出原始版本；说话人结果在单独的说话人版本中打开。"},
    {title:"按需导出",detail:"导出前可在原始版本和说话人版本之间切换。.md/.txt/.srt 可包含说话人姓名；原始内容和已有数据保持不变。"},
    {title:"切换设备不结束会议",detail:"录音时可更换扬声器/耳机或麦克风。设备被拔出时会提示，并在可能时自动切换到可用设备；之前的音频和转录仍会保留。"},
  ]},
};
releaseNotes["0.8.12"]={
  vi:{title:"Có gì mới trong Innote?",subtitle:"Nhẹ hơn cho máy yếu, phụ đề YouTube & phim 0ms có tự dịch.",close:"Đóng thông báo cập nhật",done:"Đã hiểu",once:"Chỉ tự động hiện một lần cho phiên bản này.",items:[
    {title:"Tối ưu mặc định cho máy yếu",detail:"Tự động giới hạn luồng CPU, hạ mức ưu tiên tác vụ nền, bỏ hẳn vòng lặp hỏi trạng thái liên tục và cắt độ trễ hiển thị phụ đề cục bộ mà không cần chỉnh chế độ thủ công."},
    {title:"Phụ đề YouTube & web phim độ trễ 0ms",detail:"Cài tiện ích trình duyệt kèm sẵn (Chrome/Edge) để đồng bộ phụ đề gốc từ YouTube, Netflix, Bilibili, Coursera, Udemy sang Innote hoàn toàn nội bộ (0% CPU nhận dạng giọng nói)."},
    {title:"Tự dịch miễn phí & bật song ngữ ngay trên Extension",detail:"Chọn chế độ Tự dịch miễn phí (YouTube 0đ), Dịch mượt bằng AI (có cache khi tua lại) hoặc Chỉ lời gốc, đổi ngôn ngữ dịch và bật/tắt song ngữ ngay giữa video không cần tải lại."},
    {title:"Tự chuyển sang nghe loa khi video không có sub",detail:"Nếu video không có phụ đề gốc, Innote tự chuyển sang nghe âm thanh hệ thống (độ trễ thấp, tự bỏ trễ nếu máy bận) và tự trả lại chế độ 0ms khi bạn sang video có sub."},
  ]},
  en:{title:"What’s new in Innote?",subtitle:"Lighter on modest PCs, plus 0ms auto-translated YouTube & video captions.",close:"Close update notes",done:"Got it",once:"Shown automatically once for this version.",items:[
    {title:"Lightweight by default for weak PCs",detail:"Automatically caps CPU threads, lowers background worker priority, removes idle polling loops and slashes local caption latency with zero manual performance toggles."},
    {title:"0ms YouTube & streaming video captions",detail:"Use the bundled Chrome/Edge extension to sync native subtitles from YouTube, Netflix, Bilibili, Coursera and Udemy directly to Innote locally with 0% ASR CPU usage."},
    {title:"Free auto-translate & bilingual toggle in the Extension",detail:"Switch between Free YouTube translation (0 API key), contextual AI translation with seek-back caching, or Original captions, plus change language and bilingual display mid-video without reloading."},
    {title:"Automatic loopback fallback when captions are missing",detail:"When a video has no native subtitles, Innote automatically falls back to low-latency system audio capture and seamlessly hands back to 0ms sync on the next subtitled video."},
  ]},
  ko:{title:"Innote의 새로운 기능",subtitle:"저사양 PC에서 더 가볍고, YouTube·영상 0ms 자동 번역 자막을 지원합니다.",close:"업데이트 안내 닫기",done:"확인",once:"이 버전에서 한 번만 자동으로 표시됩니다.",items:[
    {title:"저사양 PC 기본 최적화",detail:"별도 성능 설정 없이 CPU 스레드 수와 백그라운드 우선순위를 자동 조절하고 유휴 폴링을 제거해 로컬 자막 지연 시간을 크게 줄였습니다."},
    {title:"YouTube 및 웹 영상 0ms 자막 동기화",detail:"내장 Chrome/Edge 확장 프로그램으로 YouTube, Netflix, Bilibili, Coursera, Udemy의 자막을 기기 내부에서 0ms로 동기화하며 음성 인식 CPU를 쓰지 않습니다."},
    {title:"확장 프로그램에서 무료 자동 번역 및 이중 언어 전환",detail:"YouTube 무료 자동 번역, 문맥 기반 AI 번역(되감기 캐시 지원), 원문 표시와 번역 언어 및 이중 언어 표시를 영상 새로고침 없이 바로 전환하세요."},
    {title:"자막 없는 영상 자동 오디오 전환",detail:"기본 자막이 없는 영상에서는 저지연 시스템 오디오 인식으로 자동 전환하고, 자막이 있는 다음 영상으로 이동하면 다시 0ms 동기화로 복귀합니다."},
  ]},
  zh:{title:"Innote 更新了什么？",subtitle:"低配电脑默认更轻快，新增 YouTube 与视频 0ms 自动翻译字幕。",close:"关闭更新说明",done:"知道了",once:"此版本仅自动显示一次。",items:[
    {title:"面向低配电脑的默认轻量化",detail:"无需手动切换模式，自动限制 CPU 线程、降低后台任务优先级、移除空闲轮询并大幅降低本地字幕延迟。"},
    {title:"YouTube 与视频网站 0ms 同步字幕",detail:"安装随附的 Chrome/Edge 扩展，将 YouTube、Netflix、Bilibili、Coursera、Udemy 等字幕在本地 0ms 同步到 Innote，不占用语音识别 CPU。"},
    {title:"扩展内直接切换免费翻译与双语显示",detail:"支持 YouTube 免费自动翻译、AI 上下文翻译（回看自动复用缓存）与仅显示原文，播放中随时切换目标语言和双语模式无需刷新。"},
    {title:"无字幕视频自动回退到系统音频",detail:"遇到没有原生字幕的视频时自动切换低延迟系统音频识别，切回有字幕视频后自动恢复 0ms 同步并释放 CPU。"},
  ]},
};
releaseNotes["0.8.13"]={
  vi:{title:"Có gì mới trong Innote?",subtitle:"Cập nhật mượt không kẹt file, nhẹ hơn cho máy yếu và phụ đề video 0ms.",close:"Đóng thông báo cập nhật",done:"Đã hiểu",once:"Chỉ tự động hiện một lần cho phiên bản này.",items:[
    {title:"Cài đặt & cập nhật tự động mượt hơn",detail:"Bộ cài tự động đóng sạch mọi tiến trình nền của Innote và chờ Windows nhả khóa file trước khi ghi đè, khắc phục triệt để lỗi Error opening file for writing khi cập nhật."},
    {title:"Tối ưu mặc định cho máy yếu",detail:"Tự động giới hạn luồng CPU, hạ mức ưu tiên tác vụ nền, bỏ vòng lặp hỏi trạng thái khi rảnh và giảm độ trễ phụ đề cục bộ mà không cần chỉnh chế độ thủ công."},
    {title:"Phụ đề YouTube & web phim 0ms",detail:"Đi kèm tiện ích Chrome/Edge đồng bộ phụ đề gốc từ YouTube, Netflix, Bilibili, Coursera, Udemy sang Innote hoàn toàn nội bộ (0% CPU nhận dạng giọng nói)."},
    {title:"Tự dịch miễn phí & bật song ngữ trên Extension",detail:"Chọn Tự dịch miễn phí (YouTube 0đ), Dịch mượt bằng AI (có cache khi tua lại) hoặc Chỉ lời gốc, đổi ngôn ngữ dịch và bật/tắt song ngữ ngay giữa video."},
  ]},
  en:{title:"What’s new in Innote?",subtitle:"Smoother auto-updates, lighter weak-PC defaults and 0ms video captions.",close:"Close update notes",done:"Got it",once:"Shown automatically once for this version.",items:[
    {title:"Reliable auto-updates without file locks",detail:"The installer now cleanly closes all lingering Innote background workers and waits for Windows to release the executable lock before overwriting, preventing Error opening file for writing."},
    {title:"Lightweight by default for weak PCs",detail:"Automatically caps CPU threads, lowers background worker priority, removes idle polling and slashes local caption latency with zero manual performance toggles."},
    {title:"0ms YouTube & streaming video captions",detail:"Use the bundled Chrome/Edge extension to sync native subtitles from YouTube, Netflix, Bilibili, Coursera and Udemy locally to Innote with 0% ASR CPU usage."},
    {title:"Free auto-translate & bilingual toggle in the Extension",detail:"Switch between Free YouTube translation, contextual AI translation with seek-back caching, or Original captions, plus change language and bilingual display mid-video."},
  ]},
  ko:{title:"Innote의 새로운 기능",subtitle:"파일 잠금 없는 매끄러운 자동 업데이트와 저사양 최적화·0ms 영상 자막.",close:"업데이트 안내 닫기",done:"확인",once:"이 버전에서 한 번만 자동으로 표시됩니다.",items:[
    {title:"파일 잠금 오류 없는 자동 업데이트",detail:"설치 프로그램이 백그라운드 Innote 프로세스를 완전히 종료하고 Windows 파일 잠금이 해제될 때까지 기다린 뒤 덮어써 업데이트 오류를 방지합니다."},
    {title:"저사양 PC 기본 최적화",detail:"별도 성능 설정 없이 CPU 스레드 수와 백그라운드 우선순위를 자동 조절하고 유휴 폴링을 제거해 로컬 자막 지연을 줄였습니다."},
    {title:"YouTube 및 웹 영상 0ms 자막 동기화",detail:"내장 Chrome/Edge 확장으로 YouTube, Netflix, Bilibili, Coursera, Udemy 자막을 기기 내부에서 0ms로 동기화하며 음성 인식 CPU를 쓰지 않습니다."},
    {title:"확장 프로그램 무료 자동 번역 및 이중 언어",detail:"YouTube 무료 자동 번역, 문맥 기반 AI 번역(되감기 캐시), 원문 표시와 번역 언어·이중 언어 표시를 재생 중 바로 전환하세요."},
  ]},
  zh:{title:"Innote 更新了什么？",subtitle:"自动更新不再被文件占用卡住，低配电脑更轻快并支持 0ms 视频字幕。",close:"关闭更新说明",done:"知道了",once:"此版本仅自动显示一次。",items:[
    {title:"更顺畅的自动更新（修复文件占用报错）",detail:"安装程序会自动结束所有残留的 Innote 后台进程并等待 Windows 释放文件锁后再覆盖，彻底避免更新时的 Error opening file for writing 错误。"},
    {title:"低配电脑默认轻量化",detail:"无需手动切换模式，自动限制 CPU 线程、降低后台任务优先级、移除空闲轮询并大幅降低本地字幕延迟。"},
    {title:"YouTube 与视频网站 0ms 同步字幕",detail:"随附 Chrome/Edge 扩展将 YouTube、Netflix、Bilibili、Coursera、Udemy 字幕在本地 0ms 同步到 Innote，不占用语音识别 CPU。"},
    {title:"扩展内直接切换免费翻译与双语",detail:"支持 YouTube 免费自动翻译、AI 上下文翻译（回看复用缓存）与仅原文，播放中随时切换语言和双语无需刷新。"},
  ]},
};
releaseNotes["0.8.14"]={
  vi:{title:"Có gì mới trong Innote?",subtitle:"Cập nhật không bao giờ kẹt file, máy yếu chạy mượt và phụ đề video 0ms.",close:"Đóng thông báo cập nhật",done:"Đã hiểu",once:"Chỉ tự động hiện một lần cho phiên bản này.",items:[
    {title:"Cập nhật bền bỉ theo cơ chế đổi tên .old",detail:"Bộ cài tự tắt an toàn các tiến trình Innote mà không đụng vào chính bộ cài, chờ diệt virus nhả khóa tới 8 giây và tự động đổi tên file đang bị khóa sang .old (như Chrome/VS Code) để ghi bản mới không báo lỗi."},
    {title:"Tối ưu mặc định cho máy yếu",detail:"Tự động giới hạn luồng CPU, hạ mức ưu tiên tác vụ nền, bỏ vòng lặp hỏi trạng thái khi rảnh và giảm độ trễ phụ đề cục bộ mà không cần chỉnh chế độ thủ công."},
    {title:"Phụ đề YouTube & web phim 0ms",detail:"Đi kèm tiện ích Chrome/Edge đồng bộ phụ đề gốc từ YouTube, Netflix, Bilibili, Coursera, Udemy sang Innote hoàn toàn nội bộ (0% CPU nhận dạng giọng nói)."},
    {title:"Tự dịch miễn phí & bật song ngữ trên Extension",detail:"Chọn Tự dịch miễn phí (YouTube 0đ), Dịch mượt bằng AI (có cache khi tua lại) hoặc Chỉ lời gốc, đổi ngôn ngữ dịch và bật/tắt song ngữ ngay giữa video."},
  ]},
  en:{title:"What’s new in Innote?",subtitle:"Lock-proof auto-updates, lighter weak-PC defaults and 0ms video captions.",close:"Close update notes",done:"Got it",once:"Shown automatically once for this version.",items:[
    {title:"Lock-proof updates with NTFS rename fallback",detail:"The installer safely closes Innote workers without terminating itself, waits up to 8s for antivirus scan locks, and moves stubbornly locked binaries to .old (like Chrome/VS Code) so updates always succeed."},
    {title:"Lightweight by default for weak PCs",detail:"Automatically caps CPU threads, lowers background worker priority, removes idle polling and slashes local caption latency with zero manual performance toggles."},
    {title:"0ms YouTube & streaming video captions",detail:"Use the bundled Chrome/Edge extension to sync native subtitles from YouTube, Netflix, Bilibili, Coursera and Udemy locally to Innote with 0% ASR CPU usage."},
    {title:"Free auto-translate & bilingual toggle in the Extension",detail:"Switch between Free YouTube translation, contextual AI translation with seek-back caching, or Original captions, plus change language and bilingual display mid-video."},
  ]},
  ko:{title:"Innote의 새로운 기능",subtitle:"파일 잠금 없는 안전한 자동 업데이트, 저사양 최적화 및 0ms 영상 자막.",close:"업데이트 안내 닫기",done:"확인",once:"이 버전에서 한 번만 자동으로 표시됩니다.",items:[
    {title:"잠금 우회(.old 이동)로 끊김 없는 자동 업데이트",detail:"설치 프로그램이 자기 자신을 종료하지 않고 백그라운드 프로세스를 정리하며, 백신 스캔 잠금을 최대 8초 대기하고 잠긴 실행 파일은 .old로 이동해 오류 없이 덮어씁니다."},
    {title:"저사양 PC 기본 최적화",detail:"별도 성능 설정 없이 CPU 스레드 수와 백그라운드 우선순위를 자동 조절하고 유휴 폴링을 제거해 로컬 자막 지연을 줄였습니다."},
    {title:"YouTube 및 웹 영상 0ms 자막 동기화",detail:"내장 Chrome/Edge 확장으로 YouTube, Netflix, Bilibili, Coursera, Udemy 자막을 기기 내부에서 0ms로 동기화하며 음성 인식 CPU를 쓰지 않습니다."},
    {title:"확장 프로그램 무료 자동 번역 및 이중 언어",detail:"YouTube 무료 자동 번역, 문맥 기반 AI 번역(되감기 캐시), 원문 표시와 번역 언어·이중 언어 표시를 재생 중 바로 전환하세요."},
  ]},
  zh:{title:"Innote 更新了什么？",subtitle:"不再受文件锁定阻断的自动更新、低配优化与 0ms 视频字幕。",close:"关闭更新说明",done:"知道了",once:"此版本仅自动显示一次。",items:[
    {title:"自动绕过文件占用的安全更新机制",detail:"安装程序安全关闭 Innote 进程而不误杀自身，等待杀毒扫描释放锁最多 8 秒，并像 Chrome/VS Code 一样将仍被锁定的旧文件重命名为 .old，确保覆盖零报错。"},
    {title:"低配电脑默认轻量化",detail:"无需手动切换模式，自动限制 CPU 线程、降低后台任务优先级、移除空闲轮询并大幅降低本地字幕延迟。"},
    {title:"YouTube 与视频网站 0ms 同步字幕",detail:"随附 Chrome/Edge 扩展将 YouTube、Netflix、Bilibili、Coursera、Udemy 字幕在本地 0ms 同步到 Innote，不占用语音识别 CPU。"},
    {title:"扩展内直接切换免费翻译与双语",detail:"支持 YouTube 免费自动翻译、AI 上下文翻译（回看复用缓存）与仅原文，播放中随时切换语言和双语无需刷新。"},
  ]},
};
export const previewReleaseVersion = "0.8.14";
