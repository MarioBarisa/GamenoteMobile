import {Component, PropsWithChildren, ReactNode} from "react";
import * as SplashScreen from "expo-splash-screen";
import {Pressable, Text, View} from "react-native";
import i18n from "@/utils/i18n";

type State = { hasError: boolean };

export default class ErrorBoundary extends Component<PropsWithChildren, State> {
    state: State = {hasError: false};

    static getDerivedStateFromError(): State {
        return {hasError: true};
    }

    componentDidCatch() {
        void SplashScreen.hideAsync().catch(() => {});
    }

    render(): ReactNode {
        if (this.state.hasError) {
            return (
                <View style={{flex: 1, justifyContent: "center", alignItems: "center", padding: 24}}>
                    <Text style={{fontSize: 18, fontWeight: "bold", marginBottom: 8}}>{i18n.t("errorBoundary.title")}</Text>
                    <Text style={{fontSize: 14, textAlign: "center", color: "gray"}}>
                        {i18n.t("errorBoundary.message")}
                    </Text>
                    <Pressable accessibilityRole="button" onPress={() => this.setState({hasError: false})}>
                        <Text style={{padding: 16, color: "#0066CC"}}>{i18n.t("ui.retry")}</Text>
                    </Pressable>
                </View>
            );
        }
        return this.props.children;
    }
}
