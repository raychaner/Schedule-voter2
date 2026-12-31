import { PropsWithChildren } from 'react';
import { LucideTaroProvider } from 'lucide-react-taro';
import '@/app.css';
import '@/schedule.css';
import { Toaster } from '@/components/ui/toast';
import { Preset } from './presets';
import { View, Text } from '@tarojs/components';
import { releaseDemoBlocked } from './services/poll';

const App = ({ children }: PropsWithChildren) => {
  return (
    <LucideTaroProvider defaultColor="#000" defaultSize={24}>
      <Preset>{releaseDemoBlocked ? (
        <View className="schedule-page">
          <View className="empty-state"><Text>版本配置错误，暂无法使用。请联系开发者更新小程序。</Text></View>
        </View>
      ) : children}</Preset>
      <Toaster />
    </LucideTaroProvider>
  );
};

export default App;
