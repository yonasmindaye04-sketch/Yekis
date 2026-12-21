import { useI18n } from "../i18n";
import {
  CONTENT_IDS,
  SECTION_IDS,
  type ContentSection,
  type SectionId,
} from "./studioTypes";

type StudioCopyKey =
  | "studioTitle"
  | "localPreview"
  | "saving"
  | "unsavedChanges"
  | "noChanges"
  | "draftSaved"
  | "savingDraft"
  | "savedDraftAt"
  | "autosaveError"
  | "retryAutosave"
  | "autosaveConflict"
  | "moderationHiddenNotice"
  | "profilePublished"
  | "unableSave"
  | "backToProfile"
  | "undo"
  | "redo"
  | "edit"
  | "preview"
  | "livePreview"
  | "saveDraft"
  | "publish"
  | "publishConfirm"
  | "leaveConfirm"
  | "dismissError"
  | "editorAria"
  | "backendRequired"
  | "chooseTemplate"
  | "chooseTemplateHint"
  | "accentColor"
  | "coverImage"
  | "uploadCover"
  | "imagePosition"
  | "removeCover"
  | "typography"
  | "contentSpacing"
  | "avatarShape"
  | "projectImageCorners"
  | "arrangeSections"
  | "arrangeSectionsHint"
  | "identityVerification"
  | "platformReputation"
  | "moveSectionUp"
  | "moveSectionDown"
  | "toggleSection"
  | "profileContent"
  | "headlineLabel"
  | "manageSections"
  | "projectEditor"
  | "closeEditor"
  | "uploadProjectCover"
  | "coverDescription"
  | "saveProjectToDraft"
  | "cancel"
  | "portfolioHeading"
  | "addProject"
  | "featuredLabel"
  | "moveProjectUp"
  | "moveProjectDown"
  | "editProject"
  | "removeProject"
  | "removeProjectConfirm"
  | "projectTitle"
  | "shortSummary"
  | "yourRole"
  | "category"
  | "tools"
  | "projectDescription"
  | "challenge"
  | "solution"
  | "outcome"
  | "gallery"
  | "removeImage"
  | "addGalleryImages"
  | "featureProject"
  | "galleryDescription"
  | "invalidImageType"
  | "imageTooLarge"
  | "projectTitleSummaryRequired"
  | "coverAltRequired"
  | "galleryAltRequired"
  | "maxProjects"
  | "maxFeatured"
  | "addProjectsHint"
  | "addProfessionalSkills"
  | "noReviewsYet"
  | "addSectionHint"
  | "editInline"
  | "verifiedFallback"
  | "availableForWork"
  | "currentlyUnavailable"
  | "platformReputationAria"
  | "ratingLabel"
  | "jobsCompleted"
  | "earnedLabel"
  | "memberSince"
  | "revisionConflict"
  | "historyTitle"
  | "historyEmpty"
  | "historyRestore"
  | "historyRestoring"
  | "historyClose"
  | "historyHint"
  | "revisionLabel"
  | "uploadFailed"
  | "deviceDesktop"
  | "deviceTablet"
  | "deviceMobile"
  | "templateOption"
  | "accentOption"
  | "coverOption"
  | "spacingOption"
  | "typographyOption"
  | "avatarShapeOption"
  | "mediaShapeOption"
  | "layoutOption"
  | "sectionOption"
  | "colors"
  | "colorsDescription"
  | "editingLocked"
  | "openHistory"
  | "featuredBadge"
  | "toolOption"
  | "imageCount"
  | "saveHistoryNoteLabel"
  | "saveHistoryNotePlaceholder"
  | "confirmPublishTitle"
  | "confirmPublishDesc"
  | "confirmPublishBtn"
  | "confirmLeaveTitle"
  | "confirmLeaveDesc"
  | "confirmLeaveBtn"
  | "confirmRemoveTitle"
  | "confirmRemoveDesc"
  | "confirmRemoveBtn"
  | "cancelBtn"
  | "profilePreview"
  | "publishedStatus"
  | "publicProfileStatus"
  | "draftStatus"
  | "sectionVisibilityOn"
  | "sectionVisibilityOff"
  | "searchProjects"
  | "templateCardHint"
  | "allSectionsHidden"
  | "restoreSuccess"
  | "template_classic"
  | "template_showcase"
  | "template_minimal"
  | "template_studio"
  | "template_professional"
  | "accent_green"
  | "accent_blue"
  | "accent_indigo"
  | "accent_violet"
  | "accent_rose"
  | "accent_amber"
  | "accent_teal"
  | "accent_terracotta"
  | "accent_slate"
  | "accent_mono"
  | "cover_none"
  | "cover_aurora"
  | "cover_mesh"
  | "cover_horizon"
  | "cover_architecture"
  | "cover_solid"
  | "spacing_compact"
  | "spacing_balanced"
  | "spacing_spacious"
  | "typography_modern"
  | "typography_editorial"
  | "typography_technical"
  | "avatarShape_circle"
  | "avatarShape_rounded"
  | "mediaShape_sharp"
  | "mediaShape_soft"
  | "mediaShape_rounded"
  | "layout_grid"
  | "layout_list"
  | "layout_featured"
  | "section_about"
  | "section_featured"
  | "section_portfolio"
  | "section_skills"
  | "section_services"
  | "section_experience"
  | "section_education"
  | "section_certifications"
  | "section_languages"
  | "section_reviews"
  | "content_about"
  | "content_services"
  | "content_experience"
  | "content_education"
  | "content_certifications"
  | "content_languages"
  | "projectCount"
  | "sectionCount"
  | "imageAltLabel"
  | "imageAltPlaceholder"
  | "selectedSection"
  | "editSection"
  | "exportDraft"
  | "exportHint"
  | "importDraft"
  | "themeToggle"
  | "portfolioPlaceholderFallback";

type StudioCopy = Record<StudioCopyKey, string> & {
  projectFields: Record<
    "title" | "summary" | "role" | "category" | "tools" | "description" | "challenge" | "solution" | "outcome",
    string
  >;
};

const EN: StudioCopy = {
  studioTitle: "Profile Studio",
  localPreview: "Local preview · not saved",
  saving: "Saving...",
  unsavedChanges: "Unsaved changes",
  noChanges: "No changes",
  draftSaved: "Draft saved",
  savingDraft: "Saving draft...",
  savedDraftAt: "Draft saved at {time}",
  autosaveError: "Autosave failed. Your latest changes are still unsaved.",
  retryAutosave: "Retry save",
  autosaveConflict: "This profile changed in another session. Your local draft is preserved; reload the page before saving again.",
  moderationHiddenNotice: "Your published profile design is hidden by moderation until you publish a corrected version.",
  profilePublished: "Profile published",
  unableSave: "Unable to save changes.",
  backToProfile: "Back to profile",
  undo: "Undo",
  redo: "Redo",
  edit: "Edit",
  preview: "Preview",
  livePreview: "Live preview",
  saveDraft: "Save draft",
  publish: "Publish",
  publishConfirm: "Publish your profile changes?",
  leaveConfirm: "Leave without saving your changes?",
  dismissError: "Dismiss error",
  editorAria: "Profile editor",
  backendRequired: "Backend connection required",
  chooseTemplate: "Choose a template",
  chooseTemplateHint: "Change your layout without losing your content.",
  accentColor: "Accent color",
  coverImage: "Cover image",
  uploadCover: "Upload cover",
  imagePosition: "Image position",
  removeCover: "Remove cover",
  typography: "Typography",
  contentSpacing: "Content spacing",
  avatarShape: "Avatar shape",
  projectImageCorners: "Project image corners",
  arrangeSections: "Arrange sections",
  arrangeSectionsHint: "Drag sections or use the arrows. The review section always stays visible.",
  identityVerification: "Identity and verification",
  platformReputation: "Platform reputation",
  moveSectionUp: "Move {section} up",
  moveSectionDown: "Move {section} down",
  toggleSection: "Toggle {section}",
  profileContent: "Profile content",
  headlineLabel: "Professional headline",
  manageSections: "Manage sections",
  projectEditor: "Project editor",
  closeEditor: "Close editor",
  uploadProjectCover: "Upload project cover",
  coverDescription: "Cover image description",
  saveProjectToDraft: "Save project to draft",
  cancel: "Cancel",
  portfolioHeading: "Portfolio ({count}/20)",
  addProject: "Add project",
  featuredLabel: "Featured",
  moveProjectUp: "Move project up",
  moveProjectDown: "Move project down",
  editProject: "Edit {title}",
  removeProject: "Remove {title}",
  removeProjectConfirm: "Remove this project?",
  projectTitle: "Project title",
  shortSummary: "Short summary",
  yourRole: "Your role",
  category: "Category",
  tools: "Tools, separated by commas",
  projectDescription: "Project description",
  challenge: "The challenge",
  solution: "Your solution",
  outcome: "Results and outcomes",
  gallery: "Gallery ({count}/10)",
  removeImage: "Remove image",
  addGalleryImages: "Add gallery images",
  featureProject: "Feature this project",
  galleryDescription: "Image {index} description",
  invalidImageType: "Only JPEG, PNG and WebP images are supported.",
  imageTooLarge: "Maximum image size is 10 MB.",
  projectTitleSummaryRequired: "Enter a project title and summary.",
  coverAltRequired: "Enter a description for the cover image.",
  galleryAltRequired: "Enter descriptions for your gallery images.",
  maxProjects: "Maximum of 20 projects.",
  maxFeatured: "Maximum of three featured projects.",
  addProjectsHint: "Add projects to showcase your work.",
  addProfessionalSkills: "Add your professional skills.",
  noReviewsYet: "No reviews yet.",
  addSectionHint: "Add your {section}.",
  editInline: "Edit",
  verifiedFallback: "Identity Verified",
  availableForWork: "Available for Work",
  currentlyUnavailable: "Currently unavailable",
  platformReputationAria: "Platform reputation",
  ratingLabel: "Rating",
  jobsCompleted: "Jobs completed",
  earnedLabel: "Earned",
  memberSince: "Member since",
  revisionConflict: "This profile was changed in another session. Reload before saving again.",
  historyTitle: "Published revisions",
  historyEmpty: "No published revisions yet.",
  historyRestore: "Restore draft",
  historyRestoring: "Restoring...",
  historyClose: "Close revision history",
  historyHint: "Restore a published snapshot into your working draft. Publishing stays a separate step.",
  revisionLabel: "Revision {number}",
  uploadFailed: "Image upload failed.",
  deviceDesktop: "Desktop preview",
  deviceTablet: "Tablet preview",
  deviceMobile: "Mobile preview",
  templateOption: "Template: {name}",
  accentOption: "Accent: {name}",
  coverOption: "Cover: {name}",
  spacingOption: "Spacing: {name}",
  typographyOption: "Typography: {name}",
  avatarShapeOption: "Avatar shape: {name}",
  mediaShapeOption: "Image corners: {name}",
  layoutOption: "Portfolio layout: {name}",
  sectionOption: "{name}: {visible}",
  colors: "Colors",
  colorsDescription: "Choose a color for your profile.",
  editingLocked: "Editing locked",
  openHistory: "Revision history",
  featuredBadge: "Featured",
  toolOption: "Tool: {name}",
  imageCount: "{count} images",
  saveHistoryNoteLabel: "Publish note (optional)",
  saveHistoryNotePlaceholder: "What changed in this version?",
  confirmPublishTitle: "Publish profile?",
  confirmPublishDesc: "Your published profile will update immediately. You can restore an earlier revision later.",
  confirmPublishBtn: "Publish now",
  confirmLeaveTitle: "Leave without saving?",
  confirmLeaveDesc: "Unsaved changes will be lost if you leave this page.",
  confirmLeaveBtn: "Leave page",
  confirmRemoveTitle: "Remove project?",
  confirmRemoveDesc: "The project will be removed from this draft. Published profiles keep their last published revision until you publish again.",
  confirmRemoveBtn: "Remove",
  cancelBtn: "Cancel",
  profilePreview: "Profile preview",
  publishedStatus: "Published",
  publicProfileStatus: "Visible on your profile",
  draftStatus: "Draft",
  sectionVisibilityOn: "visible",
  sectionVisibilityOff: "hidden",
  searchProjects: "Search projects",
  templateCardHint: "Preview template {name}",
  allSectionsHidden: "No sections are visible. Turn a section on to show content.",
  restoreSuccess: "Revision restored into draft",
  template_classic: "Classic",
  template_showcase: "Showcase",
  template_minimal: "Minimal",
  template_studio: "Studio",
  template_professional: "Professional",
  accent_green: "Yekis Green",
  accent_blue: "Ocean",
  accent_indigo: "Indigo",
  accent_violet: "Violet",
  accent_rose: "Rose",
  accent_amber: "Amber",
  accent_teal: "Teal",
  accent_terracotta: "Terracotta",
  accent_slate: "Slate",
  accent_mono: "Monochrome",
  cover_none: "None",
  cover_aurora: "Aurora",
  cover_mesh: "Mesh",
  cover_horizon: "Horizon",
  cover_architecture: "Architecture",
  cover_solid: "Solid",
  spacing_compact: "Compact",
  spacing_balanced: "Balanced",
  spacing_spacious: "Spacious",
  typography_modern: "Modern",
  typography_editorial: "Editorial",
  typography_technical: "Technical",
  avatarShape_circle: "Circle",
  avatarShape_rounded: "Rounded",
  mediaShape_sharp: "Sharp",
  mediaShape_soft: "Soft",
  mediaShape_rounded: "Rounded",
  layout_grid: "Grid",
  layout_list: "List",
  layout_featured: "Featured",
  section_about: "About Me",
  section_featured: "Featured Work",
  section_portfolio: "Portfolio",
  section_skills: "Skills & Expertise",
  section_services: "Services",
  section_experience: "Experience",
  section_education: "Education",
  section_certifications: "Certifications",
  section_languages: "Languages",
  section_reviews: "Client Reviews",
  content_about: "About Me",
  content_services: "Services",
  content_experience: "Experience",
  content_education: "Education",
  content_certifications: "Certifications",
  content_languages: "Languages",
  projectCount: "{count} of 20 projects",
  sectionCount: "{count} sections",
  imageAltLabel: "Image description",
  imageAltPlaceholder: "Describe what this image shows",
  selectedSection: "Selected section: {name}",
  editSection: "Edit {name}",
  exportDraft: "Export / import",
  exportHint: "Download this draft as JSON, or import a saved draft. Imported changes stay local until you save or publish.",
  importDraft: "Import draft",
  themeToggle: "Toggle light or dark theme",
  portfolioPlaceholderFallback: "P",
  projectFields: {
    title: "Project title",
    summary: "Short summary",
    role: "Your role",
    category: "Category",
    tools: "Tools, separated by commas",
    description: "Project description",
    challenge: "The challenge",
    solution: "Your solution",
    outcome: "Results and outcomes",
  },
};

const AM: StudioCopy = {
  ...EN,
  studioTitle: "የፕሮፋይል ስቱዲዮ",
  localPreview: "አካባቢያዊ ቅድመ እይታ · አልተቀመጠም",
  saving: "በማስቀመጥ ላይ...",
  unsavedChanges: "ያልተቀመጡ ለውጦች",
  noChanges: "ለውጥ የለም",
  draftSaved: "ረቂቅ ተቀምጧል",
  savingDraft: "ረቂቅ በማስቀመጥ ላይ...",
  savedDraftAt: "ረቂቅ በ{time} ተቀምጧል",
  autosaveError: "ራስ-ሰር ማስቀመጥ አልተሳካም። የቅርብ ለውጦችዎ አሁንም አልተቀመጡም።",
  retryAutosave: "ማስቀመጥን ደግመው ይሞክሩ",
  autosaveConflict: "ይህ ፕሮፋይል በሌላ ስክሪን ተቀይሯል። አካባቢያዊ ረቂቅዎ ተጠብቋል፤ እንደገና ከመጫን በፊት ገጹን ይጫኑ።",
  moderationHiddenNotice: "የታተመው የፕሮፋይል ንድፍዎ በተቆጣጣሪው ተደብቋል፤ የተስተካከለ ስሪት እስክትለቅቱ ድረስ።",
  profilePublished: "ፕሮፋይል ታትሟል",
  unableSave: "ለውጦችን ማስቀመጥ አልተቻለም።",
  backToProfile: "ወደ ፕሮፋይል ተመለስ",
  undo: "ቀልብስ",
  redo: "ድገም",
  edit: "አስተካክል",
  preview: "ቅድመ እይታ",
  livePreview: "ቀጥታ ቅድመ እይታ",
  saveDraft: "ረቂቅ አስቀምጥ",
  publish: "አትም",
  publishConfirm: "የፕሮፋይል ለውጦችን ማተም ይፈልጋሉ?",
  leaveConfirm: "በማያስቀምጡ መውጣት ይፈልጋሉ?",
  dismissError: "ስህተቱን ዝጋ",
  editorAria: "የፕሮፋይል አርታኢ",
  backendRequired: "የአገልጋይ ግንኙነት ያስፈልጋል",
  chooseTemplate: "ንድፍ ይምረጡ",
  chooseTemplateHint: "ይዘትዎን ሳያጡ አቀማመጡን ይቀይሩ።",
  accentColor: "የድምቀት ቀለም",
  coverImage: "የሽፋን ምስል",
  uploadCover: "ሽፋን ይስቀሉ",
  imagePosition: "የምስል ቦታ",
  removeCover: "ሽፋን አስወግድ",
  typography: "የፊደል ዘይቤ",
  contentSpacing: "የይዘት ክፍተት",
  avatarShape: "የአቫታር ቅርጽ",
  projectImageCorners: "የፕሮጀክት ምስል ማዕዘኖች",
  arrangeSections: "ክፍሎችን ደርድሩ",
  arrangeSectionsHint: "ክፍሎችን ይጎትቱ ወይም ቀስቶችን ይጠቀሙ። የአስተያየት ክፍል ሁልጊዜ ይታያል።",
  identityVerification: "ማንነትና ማረጋገጫ",
  platformReputation: "የመድረክ ስም",
  moveSectionUp: "{section} ወደ ላይ አንቀሳቅስ",
  moveSectionDown: "{section} ወደ ታች አንቀሳቅስ",
  toggleSection: "{section} ቀያይር",
  profileContent: "የፕሮፋይል ይዘት",
  headlineLabel: "የሙያ ርዕስ",
  manageSections: "ክፍሎችን አስተዳድር",
  projectEditor: "የፕሮጀክት አርታኢ",
  closeEditor: "አርታኢውን ዝጋ",
  uploadProjectCover: "የፕሮጀክት ሽፋን ይስቀሉ",
  coverDescription: "የሽፋን ምስል መግለጫ",
  saveProjectToDraft: "ፕሮጀክቱን ወደ ረቂቅ አስቀምጥ",
  cancel: "ይቅር",
  portfolioHeading: "ፖርትፎሊዮ ({count}/20)",
  addProject: "ፕሮጀክት ጨምር",
  featuredLabel: "ተመራጭ",
  moveProjectUp: "ፕሮጀክት ወደ ላይ አንቀሳቅስ",
  moveProjectDown: "ፕሮጀክት ወደ ታች አንቀሳቅስ",
  editProject: "{title} አስተካክል",
  removeProject: "{title} አስወግድ",
  removeProjectConfirm: "ይህን ፕሮጀክት ማስወገድ ይፈልጋሉ?",
  projectTitle: "የፕሮጀክት ርዕስ",
  shortSummary: "አጭር ማጠቃለያ",
  yourRole: "የእርስዎ ሚና",
  category: "ምድብ",
  tools: "መሳሪያዎች፣ በነጠላ ሰረዝ ይለዩ",
  projectDescription: "የፕሮጀክት መግለጫ",
  challenge: "ተግዳሮቱ",
  solution: "መፍትሄዎ",
  outcome: "ውጤቶችና አንድምታ",
  gallery: "ጋለሪ ({count}/10)",
  removeImage: "ምስል አስወግድ",
  addGalleryImages: "የጋለሪ ምስሎችን ጨምር",
  featureProject: "ይህን ፕሮጀክት ተመራጭ አድርግ",
  galleryDescription: "የምስል {index} መግለጫ",
  invalidImageType: "JPEG፣ PNG እና WebP ብቻ ተቀባይነት አላቸው።",
  imageTooLarge: "ከፍተኛው የምስል መጠን 10 MB ነው።",
  projectTitleSummaryRequired: "የፕሮጀክት ርዕስና ማጠቃለያ ያስገቡ።",
  coverAltRequired: "ለሽፋን ምስሉ መግለጫ ያስገቡ።",
  galleryAltRequired: "ለጋለሪ ምስሎች መግለጫ ያስገቡ።",
  maxProjects: "ቢያንስ 20 ፕሮጀክቶች።",
  maxFeatured: "ቢያንስ ሶስት ተመራጭ ፕሮጀክቶች።",
  addProjectsHint: "ስራዎን ለማሳየት ፕሮጀክቶችን ይጨምሩ።",
  addProfessionalSkills: "የሙያ ክህሎቶችዎን ይጨምሩ።",
  noReviewsYet: "እስካሁን አስተያየት የለም።",
  addSectionHint: "{section} ይጨምሩ።",
  editInline: "አስተካክል",
  verifiedFallback: "ማንነት ተረጋግጧል",
  availableForWork: "ለሥራ ዝግጁ ነኝ",
  currentlyUnavailable: "አሁን አይገኝም",
  platformReputationAria: "የመድረክ ስም",
  ratingLabel: "ደረጃ",
  jobsCompleted: "የተጠናቀቁ ሥራዎች",
  earnedLabel: "ገቢ",
  memberSince: "አባል ከ",
  revisionConflict: "ይህ ፕሮፋይል በሌላ ስክሪን ተቀይሯል። እንደገና ካልጫኑ በኋላ ይሞክሩ።",
  historyTitle: "የታተሙ ስሪቶች",
  historyEmpty: "እስካሁን የታተመ ስሪት የለም።",
  historyRestore: "ረቂቅ መልስ",
  historyRestoring: "በመመለስ ላይ...",
  historyClose: "የስሪት ታሪክ ዝጋ",
  historyHint: "የታተመ ቅጂን ወደ ስራ ረቂቅዎ ይመልሱ። ማተም የተለየ እርምጃ ነው።",
  revisionLabel: "ስሪት {number}",
  uploadFailed: "ምስል መስቀል አልተቻለም።",
  deviceDesktop: "የዴስክቶፕ ቅድመ እይታ",
  deviceTablet: "የታብሌት ቅድመ እይታ",
  deviceMobile: "የሞባይል ቅድመ እይታ",
  templateOption: "ንድፍ፡ {name}",
  accentOption: "ድምቀት፡ {name}",
  coverOption: "ሽፋን፡ {name}",
  spacingOption: "ክፍተት፡ {name}",
  typographyOption: "የፊደል ዘይቤ፡ {name}",
  avatarShapeOption: "የአቫታር ቅርጽ፡ {name}",
  mediaShapeOption: "የምስል ማዕዘኖች፡ {name}",
  layoutOption: "የፖርትፎሊዮ አቀማመጥ፡ {name}",
  sectionOption: "{name}፡ {visible}",
  colors: "ቀለሞች",
  colorsDescription: "ለፕሮፋይልዎ ቀለም ይምረጡ።",
  editingLocked: "ማስተካከል ተቆልፏል",
  openHistory: "የስሪት ታሪክ",
  featuredBadge: "ተመራጭ",
  toolOption: "መሳሪያ፡ {name}",
  imageCount: "{count} ምስሎች",
  saveHistoryNoteLabel: "የማተም ማስታወሻ (አማራጭ)",
  saveHistoryNotePlaceholder: "በዚህ ስሪት ምን ተቀየረ?",
  confirmPublishTitle: "ፕሮፋይል ማተም?",
  confirmPublishDesc: "የታተመ ፕሮፋይልዎ ወዲያውኑ ይዘምናል። በኋላ የቀድሞ ስሪት መመለስ ይችላሉ።",
  confirmPublishBtn: "አሁን አትም",
  confirmLeaveTitle: "በማያስቀምጡ መውጣት?",
  confirmLeaveDesc: "ያልተቀመጡ ለውጦች ይጠፋሉ።",
  confirmLeaveBtn: "ውጣ",
  confirmRemoveTitle: "ፕሮጀክት ማስወገድ?",
  confirmRemoveDesc: "ፕሮጀክቱ ከዚህ ረቂቅ ይወገዳል። የታተመው ፕሮፋይል እስክትለግቡ የመጨረሻውን ስሪት ይይዛል።",
  confirmRemoveBtn: "አስወግድ",
  cancelBtn: "ይቅር",
  profilePreview: "የፕሮፋይል ቅድመ እይታ",
  publishedStatus: "ታትሟል",
  publicProfileStatus: "በፕሮፋይልዎ ላይ ይታያል",
  draftStatus: "ረቂቅ",
  sectionVisibilityOn: "ይታያል",
  sectionVisibilityOff: "ተደብቋል",
  searchProjects: "ፕሮጀክቶችን ፈልግ",
  templateCardHint: "ንድፍ {name} ይመልከቱ",
  allSectionsHidden: "ምንም ክፍል አይታይም። ይዘት ለማሳየት አንድ ክፍል ያብሩ።",
  restoreSuccess: "ስሪቱ ወደ ረቂቅ ተመልሷል",
  template_classic: "ክላሲክ",
  template_showcase: "ማሳያ",
  template_minimal: "ቀላል",
  template_studio: "ስቱዲዮ",
  template_professional: "ሙያዊ",
  accent_green: "የዬኪስ አረንጓዴ",
  accent_blue: "ውቅያኖስ",
  accent_indigo: "ኢንዲጎ",
  accent_violet: "ቫዮሌት",
  accent_rose: "ሮዝ",
  accent_amber: "አምበር",
  accent_teal: "ቲል",
  accent_terracotta: "ቴራኮታ",
  accent_slate: "ስሌት",
  accent_mono: "ነጭና ጥቁር",
  cover_none: "የለም",
  cover_aurora: "አውሮራ",
  cover_mesh: "ሜሽ",
  cover_horizon: "አድማስ",
  cover_architecture: "አርክቴክቸር",
  cover_solid: "ጠንካራ",
  spacing_compact: "ጥቅጥቅ",
  spacing_balanced: "ሚዛናዊ",
  spacing_spacious: "ሰፊ",
  typography_modern: "ዘመናዊ",
  typography_editorial: "ኤዲቶሪያል",
  typography_technical: "ቴክኒካል",
  avatarShape_circle: "ክብ",
  avatarShape_rounded: "የተጠምዘዘ",
  mediaShape_sharp: "ሹል",
  mediaShape_soft: "ለስላሳ",
  mediaShape_rounded: "የተጠምዘዘ",
  layout_grid: "ፍርግርግ",
  layout_list: "ዝርዝር",
  layout_featured: "ተመራጭ",
  section_about: "ስለ እኔ",
  section_featured: "ተመራጭ ሥራዎች",
  section_portfolio: "ፖርትፎሊዮ",
  section_skills: "ክህሎቶችና ሙያ",
  section_services: "አገልግሎቶች",
  section_experience: "ልምድ",
  section_education: "ትምህርት",
  section_certifications: "የምስክር ወረቀቶች",
  section_languages: "ቋንቋዎች",
  section_reviews: "የደንበኛ አስተያየቶች",
  content_about: "ስለ እኔ",
  content_services: "አገልግሎቶች",
  content_experience: "ልምድ",
  content_education: "ትምህርት",
  content_certifications: "የምስክር ወረቀቶች",
  content_languages: "ቋንቋዎች",
  projectCount: "{count} ከ20 ፕሮጀክቶች",
  sectionCount: "{count} ክፍሎች",
  imageAltLabel: "የምስል መግለጫ",
  imageAltPlaceholder: "ይህ ምስል ምን እንደሚያሳይ ይግለጹ",
  selectedSection: "የተመረጠ ክፍል፡ {name}",
  editSection: "{name} አስተካክል",
  exportDraft: "ላክ / አስመጣ",
  exportHint: "ይህን ረቂቅ እንደ JSON ያውርዱ ወይም የተቀመጠ ረቂቅ ያስመጡ። የተስተካከሉ ለውጦች እስክትለግቡ ወይም እስክታትሙ በአካባቢዎ ይቆያሉ።",
  importDraft: "ረቂቅ አስመጣ",
  themeToggle: "ብርሃንና ጨለማ ቀያይር",
  portfolioPlaceholderFallback: "P",
  projectFields: {
    title: "የፕሮጀክት ርዕስ",
    summary: "አጭር ማጠቃለያ",
    role: "የእርስዎ ሚና",
    category: "ምድብ",
    tools: "መሳሪያዎች፣ በነጠላ ሰረዝ ይለዩ",
    description: "የፕሮጀክት መግለጫ",
    challenge: "ተግዳሮቱ",
    solution: "መፍትሄዎ",
    outcome: "ውጤቶችና አንድምታ",
  },
};

const OM: StudioCopy = {
  ...EN,
  studioTitle: "Istuudiyoo Piroofaayilaa",
  localPreview: "Durgoo naannoo · hin olkaa'amne",
  saving: "Olkaa'aa jira...",
  unsavedChanges: "Jijjiirama hin olkaa'amne",
  noChanges: "Jijjiiramni hin jiru",
  draftSaved: "Waraqaan qopheeffamee olkaa'ameera",
  savingDraft: "Waraqaan olkaa'aa jira...",
  savedDraftAt: "Waraqaan {time}tti olkaa'ameera",
  autosaveError: "Ofumaan olkaa'uun hin milkoofne. Jijjiiramni kee dhiyoon akka hin olkaa'amne ta'a.",
  retryAutosave: "Olkaa'uu irra deebi'ii yaali",
  autosaveConflict: "Piroofaayiliin kun sessii biraa keessatti jijjiirameera. Waraqaan kee naannoo keessa turu; dura fuula fe'i.",
  moderationHiddenNotice: "Dizaayiniin piroofaayilii kee maxxanfame bulchiinsaan dhokfameera; hanga fassii sirreeffame maxxansituutti.",
  profilePublished: "Piroofaayiliin maxxanfameera",
  unableSave: "Jijjiirama olkaa'uun hin danda'amne.",
  backToProfile: "Gara piroofaayilaatti deebi'i",
  undo: "Haquu",
  redo: "Irra deebi'uu",
  edit: "Gulaali",
  preview: "Durgoo",
  livePreview: "Durgoo kallattii",
  saveDraft: "Qopheeffame olkaa'i",
  publish: "Maxxansi",
  publishConfirm: "Jijjiirama piroofaayilaa maxxansuu barbaadduu?",
  leaveConfirm: "Utuu hin olkaa'in bahuu barbaadduu?",
  dismissError: "Dogoggora cufi",
  editorAria: "Gulaalaa piroofaayilaa",
  backendRequired: "Walitti hidhata serverii barbaachisa",
  chooseTemplate: "Fakkaataa filadhu",
  chooseTemplateHint: "Qabiyyee kee hin wajjin dhabin bifa jijjiiri.",
  accentColor: "Halluu giddu-galaa",
  coverImage: "Fakkii safaraa",
  uploadCover: "Safara ol fe'i",
  imagePosition: "Bakka fakkichaa",
  removeCover: "Safara haqi",
  typography: "Akkaataa barreeffamaa",
  contentSpacing: "Hagahuu qabiyyee",
  avatarShape: "Bifa fakkii eenyummaa",
  projectImageCorners: "Kornayichi fakkii piroojektii",
  arrangeSections: "Kutaa sirreessi",
  arrangeSectionsHint: "Kutaa harkaan harkisi ykn itti fayyadami. Kutaan yaadaa yeroo hunda ni mul'ata.",
  identityVerification: "Eenyummaa fi mirkaneessa",
  platformReputation: "Kabajaa waltajjii",
  moveSectionUp: "{section} gara olii sochoosi",
  moveSectionDown: "{section} gara gadiitii sochoosi",
  toggleSection: "{section} jijjiiri",
  profileContent: "Qabiyyee piroofaayilaa",
  headlineLabel: "Mata-duree ogummaa",
  manageSections: "Kutaa bulchi",
  projectEditor: "Gulaalaa piroojektii",
  closeEditor: "Gulaalaa cufi",
  uploadProjectCover: "Safara piroojektii ol fe'i",
  coverDescription: "Ibsa fakkii safaraa",
  saveProjectToDraft: "Piroojektii gara qophii olkaa'i",
  cancel: "Dhiisi",
  portfolioHeading: "Poortifooliyoo ({count}/20)",
  addProject: "Piroojektii dabali",
  featuredLabel: "Filatamaa",
  moveProjectUp: "Piroojektii gara olii sochoosi",
  moveProjectDown: "Piroojektii gara gadiitii sochoosi",
  editProject: "{title} gulaali",
  removeProject: "{title} haqi",
  removeProjectConfirm: "Piroojektii kana haquu barbaadduu?",
  projectTitle: "Mata-duree piroojektii",
  shortSummary: "Cuunfaa gabaabaa",
  yourRole: "Gahee kee",
  category: "Ramaddii",
  tools: "Meeshaalee, koommaadhaan addaan baasi",
  projectDescription: "Ibsa piroojektii",
  challenge: "Rakkoo",
  solution: "Furmaata kee",
  outcome: "Bu'aa fi bu'aa dhumaa",
  gallery: "Galaarii ({count}/10)",
  removeImage: "Fakkii haqi",
  addGalleryImages: "Fakkiiwwan galaarii dabali",
  featureProject: "Piroojektii kana filadhu",
  galleryDescription: "Ibsa fakkii {index}",
  invalidImageType: "JPEG, PNG fi WebP qofa fudhatama.",
  imageTooLarge: "Hammayni fakkii ol'aanaan 10 MB dha.",
  projectTitleSummaryRequired: "Mata-duree fi cuunfaa piroojektii galchi.",
  coverAltRequired: "Ibsa fakkii safaraaf galchi.",
  galleryAltRequired: "Ibsa fakkiiwwan galaariif galchi.",
  maxProjects: "Yoo xiqqaate piroojektoota 20.",
  maxFeatured: "Yoo xiqqaate piroojektoota filatamoo sadii.",
  addProjectsHint: "Hojiin kee akka mul'atuuf piroojektoota dabali.",
  addProfessionalSkills: "Dandeettii ogummaa kee dabali.",
  noReviewsYet: "Hamma ammaatti yaadni hin jiru.",
  addSectionHint: "{section} kee dabali.",
  editInline: "Gulaali",
  verifiedFallback: "Eenyummaan mirkanaa'eera",
  availableForWork: "Hojiif qophiidha",
  currentlyUnavailable: "Yeroo ammaa hin argamu",
  platformReputationAria: "Kabajaa waltajjii",
  ratingLabel: "Sadarkaa",
  jobsCompleted: "Hojiiwwan xumuraman",
  earnedLabel: "Galii",
  memberSince: "Miseensa yeroo",
  revisionConflict: "Piroofaayiliin kun sessii biraa keessatti jijjiirameera. Deebi'ii fe'i.",
  historyTitle: "Maxxansaawwan maxxanfaman",
  historyEmpty: "Maxxansaan maxxanfame hin jiru.",
  historyRestore: "Qophii deebi'i",
  historyRestoring: "Deebisaa jira...",
  historyClose: "Seenaa maxxansaa cufi",
  historyHint: "Maxxansaa maxxanfame gara qophii hojii keetti deebisi. Maxxansuun tarkaanfii addaati.",
  revisionLabel: "Maxxansaa {number}",
  uploadFailed: "Fakkii ol fe'uun hin danda'amne.",
  deviceDesktop: "Durgoo desktop",
  deviceTablet: "Durgoo tablet",
  deviceMobile: "Durgoo mobaayilaa",
  colors: "Halluuwwan",
  colorsDescription: "Piroofaayila keetiif halluu filadhu.",
  editingLocked: "Gulaalli cufameera",
  openHistory: "Seenaa maxxansaa",
  featuredBadge: "Filatamaa",
  imageCount: "{count} fakkii",
  saveHistoryNoteLabel: "Yaada maxxansaa (filannoo)",
  saveHistoryNotePlaceholder: "Maxxansaa kanaan maal jijjiirame?",
  confirmPublishTitle: "Piroofaayila maxxansuu?",
  confirmPublishDesc: "Piroofaayiliin maxxanfame battalumatti ni haaromsama. Booda maxxansaa duraa deebisuu dandeessa.",
  confirmPublishBtn: "Amma maxxansi",
  confirmLeaveTitle: "Utuu hin olkaa'in bahuu?",
  confirmLeaveDesc: "Jijjiiramni hin olkaa'amne ni bada.",
  confirmRemoveTitle: "Piroojektii haquu?",
  confirmRemoveDesc: "Piroojektiin kun qophii kana keessaa ni haqama. Piroofaayiliin maxxanfame hanga maxxansituutti maxxansaa dhumaa qabata.",
  confirmRemoveBtn: "Haqi",
  cancelBtn: "Dhiisi",
  profilePreview: "Durgoo piroofaayilaa",
  publishedStatus: "Maxxanfameera",
  publicProfileStatus: "Piroofaayila kee irratti mul'ata",
  draftStatus: "Qophii",
  sectionVisibilityOn: "mul'ata",
  sectionVisibilityOff: "dhokata",
  searchProjects: "Piroojektoota barbaadi",
  templateCardHint: "Fakkaataa {name} ilaali",
  allSectionsHidden: "Kutaan tokko hin mul'atu. Qabiyyee agarsiisuuf kutaa tokko bansi.",
  restoreSuccess: "Maxxansaan gara qophiitti deebi'eera",
  template_classic: "Kilaasikii",
  template_showcase: "Agarsiisa",
  template_minimal: "Xiqqaa",
  template_studio: "Istuudiyoo",
  template_professional: "Ogummaa",
  accent_green: "Yekis Magariisa",
  accent_blue: "Galaana",
  accent_indigo: "Indiigoo",
  accent_violet: "Vaayolaa",
  accent_rose: "Roozii",
  accent_amber: "Ambar",
  accent_teal: "Tiil",
  accent_terracotta: "Teraakotaa",
  accent_slate: "Sileet",
  accent_mono: "Monokiroo",
  cover_none: "Hin jiru",
  cover_aurora: "Awrooraa",
  cover_mesh: "Meehii",
  cover_horizon: "Horizoonii",
  cover_architecture: "Arkiitkii",
  cover_solid: "Jabaa",
  spacing_compact: "Dhiibbaa",
  spacing_balanced: "Madaalawaa",
  spacing_spacious: "Bal'aa",
  typography_modern: "Ammee",
  typography_editorial: "Gulaalaa",
  typography_technical: "Teekinikaa",
  avatarShape_circle: "Geengoo",
  avatarShape_rounded: "Naannoo",
  mediaShape_sharp: "Qara",
  mediaShape_soft: "Lallaafaa",
  mediaShape_rounded: "Naannoo",
  layout_grid: "Kallattii",
  layout_list: "Tarree",
  layout_featured: "Filatamaa",
  section_about: "Waa'ee Koo",
  section_featured: "Hojiwwan Filatamoo",
  section_portfolio: "Poortifooliyoo",
  section_skills: "Dandeettii fi Ogummaa",
  section_services: "Tajaajila",
  section_experience: "Muuxannoo",
  section_education: "Barnoota",
  section_certifications: "Ragaa Mirkaneessaa",
  section_languages: "Afaanota",
  section_reviews: "Yaada Maamiltootaa",
  content_about: "Waa'ee Koo",
  content_services: "Tajaajila",
  content_experience: "Muuxannoo",
  content_education: "Barnoota",
  content_certifications: "Ragaa Mirkaneessaa",
  content_languages: "Afaanota",
  projectCount: "{count} piroojektoota 20 keessaa",
  sectionCount: "{count} kutaawwan",
  imageAltLabel: "Ibsa fakkii",
  imageAltPlaceholder: "Fakkiin kun maal agarsiisa?",
  selectedSection: "Kutaa filatame: {name}",
  editSection: "{name} gulaali",
  exportDraft: "Ergi / galchi",
  exportHint: "Qophii kana JSONiin buufadhu, ykn qophii olkaa'ame galchi. Jijjiiramni galchaame hanga olkaa'itu ykn maxxansituutti naannoo kee keessa tura.",
  importDraft: "Qophii galchi",
  themeToggle: "Addaanyaa fi dukkanaa jijjiiri",
  portfolioPlaceholderFallback: "P",
  projectFields: {
    title: "Mata-duree piroojektii",
    summary: "Cuunfaa gabaabaa",
    role: "Gahee kee",
    category: "Ramaddii",
    tools: "Meeshaalee, koommaadhaan addaan baasi",
    description: "Ibsa piroojektii",
    challenge: "Rakkoo",
    solution: "Furmaata kee",
    outcome: "Bu'aa fi bu'aa dhumaa",
  },
};

const TI: StudioCopy = {
  ...EN,
  studioTitle: "ስቱዲዮ ፕሮፋይል",
  localPreview: "ከባቢያዊ ቅድመ ርእይ · ኣይተዓቀበን",
  saving: "ይዕቀብ ኣሎ...",
  unsavedChanges: "ዘይተዓቀቡ ለውጥታት",
  noChanges: "ለውጢ የለን",
  draftSaved: "ረቂቕ ተዓቂቡ",
  savingDraft: "ረቂቕ ይዕቀብ ኣሎ...",
  savedDraftAt: "ረቂቕ ብ{time} ተዓቂቡ",
  autosaveError: "ብርሱ ምዕቃብ ኣይተኻእለን። ናይ መወዳእታ ለውጥታትካ ገና ኣይተዓቀቡን።",
  retryAutosave: "ምዕቃብ ደጊምካ ፈትን",
  autosaveConflict: "እዚ ፕሮፋይል ኣብ ካልእ ስክሪን ተቐይሩ ኣሎ። ኣብ ከባቢኻ ዘሎ ረቂቕ ተዓቂቡ ኣሎ፤ ቅድሚ ዳግም ምጽዓን ገጹ ጽዓን።",
  moderationHiddenNotice: "ዝተሓተመ ንድፊ ፕሮፋይልካ ብክንውን ተሓቢኡ ኣሎ፤ ክሳብ ዝተስተኻኸለ ቅጂ እትሓትም።",
  profilePublished: "ፕሮፋይል ተሓቲሙ",
  unableSave: "ለውጥታት ምዕቃብ ኣይተኻእለን።",
  backToProfile: "ናብ ፕሮፋይል ተመለስ",
  undo: "ምለስ",
  redo: "ደግም",
  edit: "ኣስተኻኽል",
  preview: "ቅድመ ርእይ",
  livePreview: "ቀጥታ ቅድመ ርእይ",
  saveDraft: "ረቂቕ ዓቕብ",
  publish: "ህበር",
  publishConfirm: "ለውጥታት ፕሮፋይል ምህባር ይደልዩ?",
  leaveConfirm: "ብዘይምዕቃብ ክትወጹ ትደልዩ?",
  dismissError: "ጌጋ ዕጸው",
  editorAria: "ኣስተኻኻሊ ፕሮፋይል",
  backendRequired: "ምስ ኣገልጋሊ ምትሕሓዝ የድሊ",
  chooseTemplate: "ኣብነት ምረጹ",
  chooseTemplateHint: "ትሕዝቶኹም ከይጠፍእ ኣቀማመጥ ቀይሩ።",
  accentColor: "ሕብሪ ምልኩዕ",
  coverImage: "ምስሊ ሽፋን",
  uploadCover: "ሽፋን ኣልዕሉ",
  imagePosition: "ቦታ ምስሊ",
  removeCover: "ሽፋን ኣልግስ",
  typography: "ቅርጺ ፊደል",
  contentSpacing: "ክፍተት ትሕዝቶ",
  avatarShape: "ቅርጺ ኣቫታር",
  projectImageCorners: "ኩርናዕ ምስሊ ፕሮጀክት",
  arrangeSections: "ክፍልታት ኣስርዑ",
  arrangeSectionsHint: "ክፍልታት ጎትቱ ወይ ቀስትታት ተጠቐሙ። ክፍሊ ርእይቶ ኩሉ ግዜ ይርአ።",
  identityVerification: "መንነትን ምርግጋጽን",
  platformReputation: "ስም መድረኽ",
  moveSectionUp: "{section} ናብ ላዕሊ ኣንቀሳቕስ",
  moveSectionDown: "{section} ናብ ታሕቲ ኣንቀሳቕስ",
  toggleSection: "{section} ቀይር",
  profileContent: "ትሕዝቶ ፕሮፋይል",
  headlineLabel: "ኣርእስቲ ሞያ",
  manageSections: "ክፍልታት ኣስተዳድር",
  projectEditor: "ኣስተኻኻሊ ፕሮጀክት",
  closeEditor: "ኣስተኻኻሊ ዕጸው",
  uploadProjectCover: "ሽፋን ፕሮጀክት ኣልዕሉ",
  coverDescription: "መግለጺ ምስሊ ሽፋን",
  saveProjectToDraft: "ፕሮጀክት ናብ ረቂቕ ዓቕብ",
  cancel: "ሰርዝ",
  portfolioHeading: "ፖርትፎሊዮ ({count}/20)",
  addProject: "ፕሮጀክት ወስኽ",
  featuredLabel: "ተመራጺ",
  moveProjectUp: "ፕሮጀክት ናብ ላዕሊ ኣንቀሳቕስ",
  moveProjectDown: "ፕሮጀክት ናብ ታሕቲ ኣንቀሳቕስ",
  editProject: "{title} ኣስተኻኽል",
  removeProject: "{title} ኣልግስ",
  removeProjectConfirm: "እዚ ፕሮጀክት ክትኣልግሱ ትደልዩ?",
  projectTitle: "ኣርእስቲ ፕሮጀክት",
  shortSummary: "ሓጺር መግለጺ",
  yourRole: "ግደኹም",
  category: "ምድብ",
  tools: "መሳርሒታት፣ ብኮማ ፈልዩ",
  projectDescription: "መግለጺ ፕሮጀክት",
  challenge: "ብርቱዕ ተግዳሮት",
  solution: "መፍትሒኹም",
  outcome: "ውጽኢታትን ተጽእኖን",
  gallery: "ጋለሪ ({count}/10)",
  removeImage: "ምስሊ ኣልግስ",
  addGalleryImages: "ምስልታት ጋለሪ ወስኹ",
  featureProject: "እዚ ፕሮጀክት ተመራጺ ግበር",
  galleryDescription: "መግለጺ ምስሊ {index}",
  invalidImageType: "JPEG፣ PNG ን WebP ጥራይ ይቕበሉ።",
  imageTooLarge: "ዝለዓለ ዓቐን ምስሊ 10 MB እዩ።",
  projectTitleSummaryRequired: "ኣርእስቲን መግለጺን ፕሮጀክት ኣእትዉ።",
  coverAltRequired: "ንምስሊ ሽፋን መግለጺ ኣእትዉ።",
  galleryAltRequired: "ንምስልታት ጋለሪ መግለጺ ኣእትዉ።",
  maxProjects: "እንተወሓደ 20 ፕሮጀክታት።",
  maxFeatured: "እንተወሓደ ሰለስተ ተመራጺ ፕሮጀክታት።",
  addProjectsHint: "ስራሕኩም ንምርኢት ፕሮጀክታት ወስኹ።",
  addProfessionalSkills: "ክእለታት ሞያኹም ወስኹ።",
  noReviewsYet: "ክሳብ ሕጂ ርእይቶ የለን።",
  addSectionHint: "{section} ወስኹ።",
  editInline: "ኣስተኻኽል",
  verifiedFallback: "መንነት ተረጋጊጹ",
  availableForWork: "ንስራሕ ድሉው እየ",
  currentlyUnavailable: "ሕጂ ኣይርከብን",
  platformReputationAria: "ስም መድረኽ",
  ratingLabel: "ደረጃ",
  jobsCompleted: "ዝተዛዘሙ ስራሕቲ",
  earnedLabel: "ኣታዊ",
  memberSince: "ኣባል ካብ",
  revisionConflict: "እዚ ፕሮፋይል ኣብ ካልእ ስክሪን ተቐይሩ ኣሎ። እንደገና ጫኑ።",
  historyTitle: "ዝተሓተሙ ስሪታት",
  historyEmpty: "ክሳብ ሕጂ ዝተሓተመ ስሪት የለን።",
  historyRestore: "ረቂቕ መልስ",
  historyRestoring: "ይምለስ ኣሎ...",
  historyClose: "ታሪኽ ስሪት ዕጸው",
  historyHint: "ዝተሓተመ ቅዳሕ ናብ ስራሕ ረቂቕኩም መልሱ። ምሕታም ካልእ ስጉምቲ እዩ።",
  revisionLabel: "ስሪት {number}",
  uploadFailed: "ምስሊ ምልዓል ኣይተኻእለን።",
  deviceDesktop: "ቅድመ ርእይ ዴስክቶፕ",
  deviceTablet: "ቅድመ ርእይ ታብሌት",
  deviceMobile: "ቅድመ ርእይ ሞባይል",
  colors: "ሕብርታት",
  colorsDescription: "ንፕሮፋይልኩም ሕብሪ ምረጹ።",
  editingLocked: "ምስትኽኻል ተዓጽዩ",
  openHistory: "ታሪኽ ስሪት",
  featuredBadge: "ተመራጺ",
  imageCount: "{count} ምስልታት",
  saveHistoryNoteLabel: "መዘኻኸሪ ምሕታም (ኣማራጺ)",
  saveHistoryNotePlaceholder: "ኣብዚ ስሪት እዚ እንታይ ተቐየረ?",
  confirmPublishTitle: "ፕሮፋይል ምሕታም?",
  confirmPublishDesc: "ዝተሓተመ ፕሮፋይልኩም ብቕድመ ይሕደስ። ድሕሪ ግዜ ቀዳማይ ስሪት ክትመልሱ ትኽእሉ።",
  confirmPublishBtn: "ሕጂ ህበር",
  confirmLeaveTitle: "ብዘይምዕቃብ ምውጻእ?",
  confirmLeaveDesc: "ዘይተዓቀቡ ለውጥታት ክጠፍኡ እዮም።",
  confirmRemoveTitle: "ፕሮጀክት ምእላይ?",
  confirmRemoveDesc: "ፕሮጀክት እዚ ካብዚ ረቂቕ ይእለ። ዝተሓተመ ፕሮፋይል ክሳብ ትሕትሙ ናይ መወዳእታ ስሪት ይሕዝ።",
  confirmRemoveBtn: "ኣልግስ",
  cancelBtn: "ሰርዝ",
  profilePreview: "ቅድመ ርእይ ፕሮፋይል",
  publishedStatus: "ተሓቲሙ",
  publicProfileStatus: "ኣብ ፕሮፋይልኩም ይርአ",
  draftStatus: "ረቂቕ",
  sectionVisibilityOn: "ይርአ",
  sectionVisibilityOff: "ተሸሺሩ",
  searchProjects: "ፕሮጀክታት ድለ",
  templateCardHint: "ኣብነት {name} ርአ",
  allSectionsHidden: "ክፍሊ ኣይርአን። ትሕዝቶ ንምርኢት ክፍሊ ኣብሩ።",
  restoreSuccess: "ስሪት ናብ ረቂቕ ተመሊሱ",
  template_classic: "ክላሲክ",
  template_showcase: "ምሳልያ",
  template_minimal: "ቀሊል",
  template_studio: "ስቱዲዮ",
  template_professional: "ሞያዊ",
  accent_green: "የኪስ ቀጠልያ",
  accent_blue: "ውቅያኖስ",
  accent_indigo: "ኢንዲጎ",
  accent_violet: "ቫዮሌት",
  accent_rose: "ሮዝ",
  accent_amber: "ኣምበር",
  accent_teal: "ቲል",
  accent_terracotta: "ቴራኮታ",
  accent_slate: "ስሌት",
  accent_mono: "ምንም ሕብሪ",
  cover_none: "የለን",
  cover_aurora: "አውሮራ",
  cover_mesh: "ሜሽ",
  cover_horizon: "ኣድማስ",
  cover_architecture: "ኣርኪቴክቸር",
  cover_solid: "ጽኑዕ",
  spacing_compact: "ጽቕጥቕ",
  spacing_balanced: "ሚዛናዊ",
  spacing_spacious: "ሰፊሕ",
  typography_modern: "ዘመናዊ",
  typography_editorial: "ኤዲቶርያል",
  typography_technical: "ቴክኒካዊ",
  avatarShape_circle: "ክቡ",
  avatarShape_rounded: "ዝተኸበበ",
  mediaShape_sharp: "ሓርበ",
  mediaShape_soft: "ልስሉስ",
  mediaShape_rounded: "ዝተኸበበ",
  layout_grid: "መግለጺ",
  layout_list: "ዝርዝር",
  layout_featured: "ተመራጺ",
  section_about: "ብዛዕባይ",
  section_featured: "ተመራጺ ስራሕቲ",
  section_portfolio: "ፖርትፎሊዮ",
  section_skills: "ክእለታትን ሞያን",
  section_services: "ኣገልግሎታት",
  section_experience: "ተመኩሮ",
  section_education: "ትምህርቲ",
  section_certifications: "ምስክር ወረቐት",
  section_languages: "ቋንቋታት",
  section_reviews: "ርእይቶ ዓማዊል",
  content_about: "ብዛዕባይ",
  content_services: "ኣገልግሎታት",
  content_experience: "ተመኩሮ",
  content_education: "ትምህርቲ",
  content_certifications: "ምስክር ወረቀት",
  content_languages: "ቋንቋታት",
  projectCount: "{count} ካብ 20 ፕሮጀክታት",
  sectionCount: "{count} ክፍልታት",
  imageAltLabel: "መግለጺ ምስሊ",
  imageAltPlaceholder: "እዚ ምስሊ እንታይ ከም ዘርኢ ግለጹ",
  selectedSection: "ዝተመረጸ ክፍሊ፡ {name}",
  editSection: "{name} ኣስተኻኽል",
  exportDraft: "ስደድ / ኣስግብር",
  exportHint: "እዚ ረቂቕ ከም JSON ኣውርዱ ወይ ዝተዓቀበ ረቂቕ ኣስግብሩ። ዝተዛወሩ ለውጥታት ክሳብ ትዕቅቡ ወይ ትሕትሙ ኣብ ከባቢኹም ይጸንሑ።",
  importDraft: "ረቂቕ ኣስግብር",
  themeToggle: "ብርሃንን ጸልማትን ቀይር",
  portfolioPlaceholderFallback: "P",
  projectFields: {
    title: "ኣርእስቲ ፕሮጀክት",
    summary: "ሓጺር መግለጺ",
    role: "ግደኹም",
    category: "ምድብ",
    tools: "መሳርሒታት፣ ብኮማ ፈልዩ",
    description: "መግለጺ ፕሮጀክት",
    challenge: "ብርቱዕ ተግዳሮት",
    solution: "መፍትሒኹም",
    outcome: "ውጽኢታትን ተጽእኖን",
  },
};

const COPIES: Record<"en" | "am" | "om" | "ti", StudioCopy> = {
  en: EN,
  am: AM,
  om: OM,
  ti: TI,
};

export function interpolate(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in values ? String(values[key]) : "",
  );
}

export function sectionCopy(
  copy: StudioCopy,
  id: SectionId,
): string {
  return (copy as unknown as Record<string, string>)[`section_${id}`] ?? id;
}

export function contentCopy(
  copy: StudioCopy,
  id: ContentSection,
): string {
  return (copy as unknown as Record<string, string>)[`content_${id}`] ?? id;
}

export function studioCopyFor(language: string): StudioCopy {
  return COPIES[language as keyof typeof COPIES] ?? EN;
}

export function useStudioCopy(): {
  copy: StudioCopy;
  t: (template: string, values?: Record<string, string | number>) => string;
} {
  const { language } = useI18n();
  const copy = studioCopyFor(language);
  return {
    copy,
    t: (template, values = {}) => interpolate(template, values),
  };
}

export type { StudioCopy, StudioCopyKey };
export { SECTION_IDS, CONTENT_IDS };
