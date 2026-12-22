import LegalDocument from "@/components/LegalDocument";
import document from "@/constants/terms.json";

export default function TermsOfService() {
    return <LegalDocument document={document}/>;
}
