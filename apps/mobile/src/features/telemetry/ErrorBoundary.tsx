import { Component, type ErrorInfo, type ReactNode } from "react";
import { track } from "@/features/analytics";
import { Button, Card, Heading, Screen, Text, space } from "@/ui";
import { recordErrorLog } from "./client";

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
};

export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, _errorInfo: ErrorInfo): void {
    try {
      recordErrorLog(error, { isFatal: true });
      track("error_shown", { screen: "app", error_code: "render_error" });
    } catch {
      // Never throw from an error boundary reporter.
    }
  }

  private readonly handleRetry = () => {
    this.setState({ hasError: false });
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <Screen style={{ justifyContent: "center", padding: space.lg }}>
        <Card style={{ gap: space.md }}>
          <Heading level={2}>Something went wrong</Heading>
          <Text variant="body" color="textMuted">
            An unexpected error occurred while displaying this screen. Tap Try Again to reload the view.
          </Text>
          <Button title="Try Again" icon="refresh" onPress={this.handleRetry} fullWidth />
        </Card>
      </Screen>
    );
  }
}
